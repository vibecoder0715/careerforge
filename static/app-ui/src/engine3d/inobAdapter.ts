// INOB adapter: binds cartridge.inobCharacters to the 3D stage and the OS event bus.
// Ported from @inob/runtime (SpeechArbiter: one NPC speaks at a time, UtteranceTracker, typed
// event bus) and wired strictly to the live AI brain via Forge resolvers (`npcRespond` &
// `ttsSynthesize`) or local/Forge standalone bridge. Zero scripted fallback dialogue.
import { SentenceChunker, simplifySpokenText, toDisplaySpans, type DisplaySpan } from '@shared/inobCore';
import { normalizeInobAction } from '@shared/osContract';
import type { SessionEvent } from '@shared/evaluation';
import { call } from '../api';
import type { InobCharacter, Mood, NpcTurnOutput, SimulationCartridge } from '../types';
import type { SimStore } from '../os/vfsStore';
import { CATALOG } from './assets';
import { playClip, speakBrowser, stopSpeaking, type VoiceProfile } from './voice';

export type InobEvent =
  | { type: 'ai_tag'; npcId: string; action: string; mood: Mood; source: string }
  | { type: 'ai_error'; npcId: string; message: string }
  | { type: 'speech_start'; npcId: string; text: string; utteranceId: number }
  | { type: 'subtitle'; npcId: string; text: string; display: DisplaySpan[]; utteranceId: number }
  | { type: 'speech_end'; npcId: string; utteranceId: number; interrupted: boolean }
  | { type: 'thinking'; npcId: string; active: boolean };

interface Utterance { id: number; npcId: string; text: string; origin: 'reply' | 'trigger' }

// Resolver budget is 11.5 s (npcBridge); the extra margin covers the Forge bridge round-trip.
const NPC_TIMEOUT_MS = 14_000;
const MAX_QUEUE = 4;
const DEFAULT_VOICE: VoiceProfile = { pitch: 1, rate: 1, preferFemale: false };

// ttsSynthesize (npcBridge) reasons meaning the colleague has no usable voice key at all.
const TTS_NO_KEY_RE = /No ttsSecretRef|is not an ElevenLabs key|is not configured/i;
// A key chain that also hit a timeout, an HTTP error or the time budget may still work later.
const TTS_TRANSIENT_RE = /HTTP \d|request failed|time budget/i;
function isMissingVoiceKey(reason: unknown): boolean {
  const r = typeof reason === 'string' ? reason : '';
  return TTS_NO_KEY_RE.test(r) && !TTS_TRANSIENT_RE.test(r);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then((v) => (clearTimeout(t), resolve(v)), (e) => (clearTimeout(t), reject(e)));
  });
}

export function voiceFor(npc: Pick<InobCharacter, 'glbModelId'>): VoiceProfile {
  const v = CATALOG.characters[npc.glbModelId]?.voice;
  return v ? { pitch: v.pitch, rate: v.rate, preferFemale: v.preferFemale } : DEFAULT_VOICE;
}

export class InobAdapter {
  private listeners = new Set<(e: InobEvent) => void>();
  private queue: Utterance[] = [];
  private speaking: Utterance | null = null;
  private draining = false;
  private nextId = 1;
  private firedTriggers = new Set<string>();
  private history = new Map<string, Array<{ user: string; assistant: string }>>();
  /** Uncapped turns per NPC: history is capped, so its length cannot drive the scripted tree. */
  private turnCount = new Map<string, number>();
  /** Last trigger line per NPC, told to the model once on the next turn so it does not repeat it. */
  private lastSaid = new Map<string, string>();
  private ttsUnavailable = new Set<string>();
  private unbind: (() => void) | null = null;
  private stopped = false;
  muted = false;
  /** Use ElevenLabs clips when the NPC has a ttsSecretRef configured in the Vault. */
  useCloudVoice = true;

  constructor(private readonly store: SimStore, private readonly cartridge: SimulationCartridge) {}

  on(fn: (e: InobEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(e: InobEvent) {
    for (const l of [...this.listeners]) {
      try {
        l(e);
      } catch {
        // listeners never break the bus
      }
    }
  }

  /** Bind every NPC's stateTriggers to the OS event bus. Each trigger fires once per attempt. */
  start(): void {
    this.stopped = false;
    this.unbind?.();
    this.unbind = this.store.onEvent((e) => this.onOsEvent(e));
  }

  stop(): void {
    this.stopped = true;
    this.unbind?.();
    this.unbind = null;
    this.queue = [];
    this.interrupt();
  }

  private onOsEvent(e: SessionEvent) {
    for (const npc of this.cartridge.inobCharacters) {
      for (const trig of npc.stateTriggers) {
        if (trig.onEvent !== e.event) continue;
        const key = `${npc.id}::${trig.onEvent}`;
        if (this.firedTriggers.has(key)) continue;
        this.firedTriggers.add(key);
        this.store.shiftMood(npc.id, trig.moodShift);
        this.store.npcSpeaks(npc.id, trig.spokenLine);
        this.lastSaid.set(npc.id, trig.spokenLine);
        this.emit({ type: 'ai_tag', npcId: npc.id, action: trig.moodShift === 'skeptical' ? 'cross_arms' : 'nod', mood: trig.moodShift, source: 'trigger' });
        this.enqueue(npc.id, trig.spokenLine, 'trigger');
      }
    }
  }

  /** Unique OS events seen so far (last 20), passed to the NPC so replies can react to progress. */
  firedEvents(): string[] {
    const seen: string[] = [];
    for (const ev of this.store.getState().eventLog) if (!seen.includes(ev.event)) seen.push(ev.event);
    return seen.slice(-20);
  }

  isSpeaking(npcId?: string): boolean {
    return !!this.speaking && (!npcId || this.speaking.npcId === npcId);
  }

  /** One conversational turn through the live AI brain. Emits `ai_error` and throws on failure (never fabricates scripted replies). */
  async talk(npcId: string, userText: string, sceneFacts: string[] = [], progressFacts: string[] = []): Promise<NpcTurnOutput> {
    const npc = this.cartridge.inobCharacters.find((n) => n.id === npcId);
    if (!npc) throw new Error(`Unknown colleague ${npcId}`);
    const text = userText.trim().slice(0, 1200);
    if (!text) throw new Error('Enter a message first.');
    const hist = this.history.get(npcId) ?? [];
    const currentMood = this.store.getState().npcMoods[npcId] ?? npc.initialMood;
    const fired = this.firedEvents();
    const turnIndex = this.turnCount.get(npcId) ?? 0;
    const said = this.lastSaid.get(npcId);
    this.lastSaid.delete(npcId);
    // Put the instruction first and cap `said` so npcBridge's 220-char fact slice never truncates it.
    const facts = (said ? [`Do not repeat what you just said: "${said.slice(0, 150)}".`, ...sceneFacts] : sceneFacts).slice(0, 6);
    const pFacts = progressFacts.slice(0, 6);
    this.emit({ type: 'thinking', npcId, active: true });
    let out: NpcTurnOutput;
    try {
      out = await withTimeout(
        call<NpcTurnOutput>('npcRespond', { cartridgeId: this.cartridge.id, npcId, userText: text, history: hist.slice(-6), firedEvents: fired, currentMood, sceneFacts: facts, progressFacts: pFacts, turnIndex }),
        NPC_TIMEOUT_MS,
      );
      if (!out?.spokenText) throw new Error('Colleague returned an empty response. Retry in a moment.');
    } catch (e) {
      if (said) this.lastSaid.set(npcId, said);
      const message = (e as Error)?.message === 'timeout'
        ? `${npc.aliasName.split(/\s+[—–-]\s+/)[0] ?? npc.aliasName} timed out waiting for live AI. Click Retry or resend.`
        : ((e as Error)?.message || 'Live AI colleague request failed.');
      this.emit({ type: 'ai_error', npcId, message });
      throw new Error(message);
    } finally {
      this.emit({ type: 'thinking', npcId, active: false });
    }
    this.turnCount.set(npcId, turnIndex + 1);
    if (this.stopped) return out;
    this.history.set(npcId, [...hist, { user: text, assistant: out.spokenText }].slice(-8));
    this.store.recordDialogue(npcId, text, out.spokenText, out.mood, out.source);
    const action = normalizeInobAction(out.action) ?? 'talk';
    this.emit({ type: 'ai_tag', npcId, action, mood: out.mood, source: out.source });
    this.enqueue(npcId, out.spokenText, 'reply');
    return out;
  }

  /** SpeechArbiter: replies pre-empt queued trigger lines; only one colleague speaks at a time. */
  private enqueue(npcId: string, text: string, origin: Utterance['origin']) {
    const clean = simplifySpokenText(text);
    if (!clean) return;
    const u: Utterance = { id: this.nextId++, npcId, text: clean, origin };
    if (origin === 'reply') this.queue = [u, ...this.queue.filter((q) => q.npcId !== npcId || q.origin === 'reply')];
    else this.queue.push(u);
    if (this.queue.length > MAX_QUEUE) this.queue = this.queue.slice(0, MAX_QUEUE);
    if (!this.draining) void this.drain();
  }

  /** Stop the current line (the trainee started talking or left the stage). */
  interrupt(): void {
    const cur = this.speaking;
    stopSpeaking();
    if (cur) {
      this.speaking = null;
      this.emit({ type: 'speech_end', npcId: cur.npcId, utteranceId: cur.id, interrupted: true });
    }
  }

  /** Single consumer: a second drain() while one is awaiting TTS would play two lines at once. */
  private async drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (!this.stopped && this.queue.length) {
        const u = this.queue.shift()!;
        this.speaking = u;
        this.emit({ type: 'speech_start', npcId: u.npcId, text: u.text, utteranceId: u.id });
        await this.speak(u);
        if (this.speaking?.id === u.id) {
          this.speaking = null;
          this.emit({ type: 'speech_end', npcId: u.npcId, utteranceId: u.id, interrupted: false });
        }
      }
    } finally {
      this.draining = false;
    }
  }

  private async speak(u: Utterance) {
    const npc = this.cartridge.inobCharacters.find((n) => n.id === u.npcId);
    const voice = npc ? voiceFor(npc) : DEFAULT_VOICE;
    const chunker = new SentenceChunker();
    const sentences = [...chunker.push(u.text), ...chunker.end()];
    const showAll = () => this.emit({ type: 'subtitle', npcId: u.npcId, text: u.text, display: toDisplaySpans(u.text), utteranceId: u.id });

    // Cloud voice: one clip per utterance; any failure falls back to browser speech for this line.
    if (!this.muted && this.useCloudVoice && npc?.ttsSecretRef && !this.ttsUnavailable.has(npc.id)) {
      try {
        const res = await withTimeout(call<{ audioBase64?: string; contentType?: string; fallback?: string; reason?: string }>('ttsSynthesize', { cartridgeId: this.cartridge.id, npcId: npc.id, text: u.text, preferFemale: voice.preferFemale }), 15_000);
        if (this.speaking?.id !== u.id) return;
        if (res?.audioBase64) {
          // Mute pressed while the clip was on its way: use the silent caption path below instead.
          if (!this.muted) {
            showAll();
            try {
              await playClip(res.audioBase64, res.contentType);
              return;
            } catch {
              // autoplay blocked or bad clip: speak this line in the browser instead
            }
          }
        } else if (isMissingVoiceKey(res?.reason)) this.ttsUnavailable.add(npc.id); // no usable key: stop asking
        // Any other fallback (timeout, HTTP 429, oversized clip) only affects this line.
      } catch {
        // a slow call (timeout) only affects this line; cloud voice stays on for later lines
        if (this.speaking?.id !== u.id) return;
      }
    }

    // Browser speech, sentence by sentence, with a subtitle per sentence.
    for (const s of sentences.length ? sentences : [u.text]) {
      if (this.stopped || this.speaking?.id !== u.id) return;
      this.emit({ type: 'subtitle', npcId: u.npcId, text: s, display: toDisplaySpans(s), utteranceId: u.id });
      await speakBrowser(s, voice, { muted: this.muted });
    }
  }
}
