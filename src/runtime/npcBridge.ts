// Play-time INOB NPC proxy. Trainee text is PII-scrubbed, the NPC's secretRef is resolved
// server-side (KEY_1 <-> KEY_2 failover, then fallbackSecretRefs on any LLM provider), and every
// colleague reply runs genuinely through the live AI brain + @inob/core pipeline with zero scripted fallbacks.

import type { InobCharacter, Mood, SimulationCartridge } from '../types/cartridge';
import { buildPrompt, finalizeReply, simplifySpokenText, type DisplaySpan } from '../shared/inobCore';
import { anyLlmKey, generateWithFailover } from '../llm/gemini';
import { AliasEngine, type PiiMap } from '../privacy/piiScrubber';
import { store } from '../storage/store';
import { MAX_TTS_FALLBACKS, getSlot, pinnedModel, resolveSecret } from '../vault/secretVault';
import { redactSecrets } from '../shared/secretPatterns';

export interface NpcTurnInput {
  cartridge: SimulationCartridge;
  npcId: string;
  userText: string;
  history?: Array<{ user: string; assistant: string }>;
  firedEvents?: string[];
  currentMood?: Mood;
  sceneFacts?: string[];
  /** Observable shared workplace progress (e.g. ticket board status, pitch state — never private screen files). */
  progressFacts?: string[];
  /** Uncapped per-NPC turn counter from the client; history is capped, so its length stops growing. */
  turnIndex?: number;
  /** Draft id of a compiled cartridge so trainee messages reuse its encrypted pii-map aliases. */
  draftId?: string;
}
export interface NpcTurnOutput {
  npcId: string;
  spokenText: string;
  display: DisplaySpan[];
  action: string;
  mood: Mood;
  source: 'llm';
  model?: string;
  keyVar?: string;
  failedOver?: boolean;
  note?: string;
}

const MOODS: Mood[] = ['neutral', 'supportive', 'urgent', 'skeptical'];

export async function npcRespond(input: NpcTurnInput): Promise<NpcTurnOutput> {
  const npc: InobCharacter | undefined = input.cartridge.inobCharacters.find((n) => n.id === input.npcId);
  if (!npc) throw new Error(`Unknown NPC '${input.npcId}'.`);
  const engine = new AliasEngine();
  // Seed the compiled build's encrypted alias table (if any) so raw source names typed by the trainee
  // map onto the exact same [PERSON_n]/[CLIENT_A] placeholders before anything reaches an LLM.
  if (input.draftId) engine.seedFromPiiMap(await store().getSecret<PiiMap>(`pii-map:${input.draftId}`).catch(() => undefined));
  // New trainee PII must not reuse alias numbers the cartridge already uses ([AMOUNT_1] in a persona).
  engine.reserveFrom(JSON.stringify(input.cartridge));
  // History first, oldest to newest, so earlier turns keep their alias numbers from turn to turn.
  const history = (input.history ?? []).slice(-6).map((t) => ({ user: engine.scrub(String(t.user ?? '').slice(0, 600)), assistant: engine.scrub(String(t.assistant ?? '').slice(0, 600)) }));
  const userText = engine.scrub(String(input.userText ?? '').slice(0, 1200));
  if (!userText.trim()) throw new Error('Say or type a message before sending.');
  if (!(await anyLlmKey(npc.secretRef, npc.fallbackSecretRefs))) {
    throw new Error(`No live AI key is configured for ${npc.aliasName} (${npc.secretRef}). Configure your API key in Vault / environment or connect via Forge OAuth.`);
  }
  const fired = (input.firedEvents ?? []).filter((e) => typeof e === 'string').slice(-20);
  const mood: Mood = MOODS.includes(input.currentMood as Mood) ? (input.currentMood as Mood) : npc.initialMood;
  const observable = [
    ...(input.sceneFacts ?? []).slice(0, 6),
    ...(input.progressFacts ?? []).slice(0, 6),
  ]
    .map((f) => engine.scrub(String(f).slice(0, 220)).trim())
    .filter(Boolean);

  const facts = [
    `Your mood right now: ${mood}.`,
    `Simulation: ${input.cartridge.title}.`,
    'You cannot see the trainee desktop or unread drafts unless shown on the shared board or explained by the trainee.',
    ...(fired.length ? [`Recent observable events: ${[...new Set(fired)].slice(-6).join(', ')}.`] : []),
    ...observable,
  ];
  const messages = buildPrompt({ name: npc.aliasName, persona: npc.systemPrompt, history, contextLines: facts, userText });
  const res = await generateWithFailover({
    secretRef: npc.secretRef,
    fallbackSecretRefs: npc.fallbackSecretRefs,
    purpose: 'fast',
    messages,
    maxOutputTokens: 600,
    thinkingLevel: 'minimal',
    temperature: 0.7,
    timeoutMs: 9000,
    budgetMs: 11500,
  });
  if (!res.ok) {
    throw new Error(redactSecrets(`Live AI brain unavailable for ${npc.aliasName}: ${res.reason}. Check Vault / environment AI keys.`));
  }
  const reply = finalizeReply(res.text, 3);
  if (!reply.speech) {
    throw new Error(`${npc.aliasName}'s live AI response was empty (${res.model}). Please try sending your message again.`);
  }
  return {
    npcId: npc.id,
    spokenText: reply.speech,
    display: reply.display,
    action: reply.action,
    mood: reply.face ?? mood,
    source: 'llm',
    model: res.model,
    keyVar: res.keyVar,
    failedOver: res.failedOver,
  };
}

// ── ElevenLabs TTS bridge (ported from _refs/chill/ai/brain/ttsBridge.ts) ───────────────────────
const PREMADE_VOICES = {
  female: ['21m00Tcm4TlvDq8ikWAM', 'EXAVITQu4vr4xnSDxMaL', 'XrExE9yKIg1WjnnlVkGX'],
  male: ['pNInz6obpgDQGcFmaJgB', 'TxGEqnHWrfWFTfGW9XjX', 'ErXwobaYiN019PkySvjV'],
};
const clipCache = new Map<string, string>();
const hash = (s: string) => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);

const DEFAULT_TTS_MODEL = 'eleven_turbo_v2_5';
// The browser gives up on ttsSynthesize after 15 s (inobAdapter), so the whole chain, including
// resolver start-up and KVS reads, must finish well inside that window.
const TTS_BUDGET_MS = 11000;
const TTS_KEY_TIMEOUT_MS = 6500;

/**
 * Voice chain: ttsSecretRef, then ttsFallbackSecretRefs, each an ElevenLabs key. Any failure on
 * one key (ElevenLabs reports an exhausted quota as HTTP 401) moves to the next; browser speech
 * is the final fallback.
 */
export async function ttsSynthesize(input: { cartridge: SimulationCartridge; npcId: string; text: string; preferFemale?: boolean }): Promise<{ audioBase64: string; contentType: string; cached: boolean; keyVar?: string } | { fallback: 'browser'; reason: string }> {
  const npc = input.cartridge.inobCharacters.find((n) => n.id === input.npcId);
  if (!npc?.ttsSecretRef) return { fallback: 'browser', reason: 'No ttsSecretRef on this character.' };
  const text = simplifySpokenText(String(input.text ?? '')).slice(0, 400);
  if (!text) return { fallback: 'browser', reason: 'Empty text.' };
  const pool = input.preferFemale ? PREMADE_VOICES.female : PREMADE_VOICES.male;
  const voiceId = pool[hash(npc.id) % pool.length]!;
  const fallbacks = Array.isArray(npc.ttsFallbackSecretRefs) ? npc.ttsFallbackSecretRefs.slice(0, MAX_TTS_FALLBACKS) : [];
  const chain = [...new Set([npc.ttsSecretRef, ...fallbacks].filter((v): v is string => typeof v === 'string'))];
  const deadline = Date.now() + TTS_BUDGET_MS;
  const reasons: string[] = [];
  for (const ref of chain) {
    const left = deadline - Date.now();
    if (left < 2000) {
      reasons.push('time budget used');
      break;
    }
    const slot = await getSlot(ref);
    if (slot?.provider !== 'elevenlabs') {
      reasons.push(`${ref} is not an ElevenLabs key`);
      continue;
    }
    const secret = await resolveSecret(ref);
    if (!secret) {
      reasons.push(`${ref} is not configured`);
      continue;
    }
    const model = (await pinnedModel(ref)) ?? slot.defaultModel ?? DEFAULT_TTS_MODEL;
    const cacheKey = `${voiceId}:${model}:${text}`;
    const cached = clipCache.get(cacheKey);
    if (cached) return { audioBase64: cached, contentType: 'audio/mpeg', cached: true, keyVar: ref };
    try {
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_64`, {
        method: 'POST',
        redirect: 'error',
        headers: { 'xi-api-key': secret.value, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
        body: JSON.stringify({ text, model_id: model, voice_settings: { stability: 0.5, similarity_boost: 0.75 } }),
        signal: AbortSignal.timeout(Math.floor(Math.min(TTS_KEY_TIMEOUT_MS, left))),
      });
      if (!res.ok || !res.headers.get('content-type')?.startsWith('audio/mpeg')) {
        await res.body?.cancel().catch(() => undefined);
        reasons.push(`${ref}: HTTP ${res.status}`);
        continue;
      }
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > 1_500_000) return { fallback: 'browser', reason: 'Clip too large.' };
      const b64 = bytes.toString('base64');
      if (clipCache.size > 60) clipCache.delete(clipCache.keys().next().value!);
      clipCache.set(cacheKey, b64);
      return { audioBase64: b64, contentType: 'audio/mpeg', cached: false, keyVar: ref };
    } catch {
      reasons.push(`${ref}: request failed`);
    }
  }
  return { fallback: 'browser', reason: redactSecrets(`ElevenLabs unavailable (${reasons.join('; ') || 'no voice key'}).`) };
}
