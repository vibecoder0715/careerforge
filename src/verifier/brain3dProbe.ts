// Gate 5 — Static prompt cap (0 tokens) + ONE combined Brain-to-3D connectivity probe against the
// primary NPC's secretRef. Verifies the model returns parseable JSON whose action maps onto a real
// inobAdapter animation handler. Without a key, verifies scriptedFallbackTree resilience instead.

import type { VerifierError } from '../types/cartridge';
import { anyLlmKey, generateWithFailover, parseJsonReply } from '../llm/gemini';
import { normalizeInobAction } from '../shared/osContract';
import { GLB_CATALOG } from '../catalog/glbCatalog';

export const PROBE_PROMPT = 'Return ONLY this JSON object and nothing else: {"ok":true,"action":"wave","mood":"neutral"}';
const MOODS = ['neutral', 'supportive', 'urgent', 'skeptical'];

export interface ProbeSummary {
  staticCapOk: boolean;
  connectivityMode: 'live_llm_verified' | 'scripted_fallback_verified' | 'not_run' | 'failed';
  npcId?: string;
  keyVar?: string;
  model?: string;
  latencyMs?: number;
  failedOver?: boolean;
  action?: string;
  animation?: string;
  mood?: string;
  note?: string;
}

type Loose = Record<string, any>;

export async function runBrain3dProbe(cartridge: unknown, opts: { live?: boolean } = {}): Promise<{ errors: VerifierError[]; summary: ProbeSummary }> {
  const c = (cartridge ?? {}) as Loose;
  const npcs: Loose[] = Array.isArray(c.inobCharacters) ? c.inobCharacters : [];
  const errors: VerifierError[] = [];
  npcs.forEach((n, i) => {
    const len = String(n?.systemPrompt ?? '').length;
    if (len > 900) errors.push({ gate: 'BRAIN_3D_PROBE', path: `inobCharacters[${i}].systemPrompt`, code: 'PROMPT_CAP_EXCEEDED', fix: `systemPrompt is ${len} chars; trim it to 900 or fewer.` });
  });
  const summary: ProbeSummary = { staticCapOk: errors.length === 0, connectivityMode: 'not_run' };
  const primary = npcs[0];
  if (!primary) {
    errors.push({ gate: 'BRAIN_3D_PROBE', path: 'inobCharacters[0]', code: 'NO_PRIMARY_NPC', fix: 'Add at least one INOB character.' });
    summary.connectivityMode = 'failed';
    return { errors, summary };
  }
  summary.npcId = String(primary.id ?? '');
  const fallbackOk = Array.isArray(primary.scriptedFallbackTree) && primary.scriptedFallbackTree.length >= 2;
  const secretRef = String(primary.secretRef ?? '');
  const fallbackSecretRefs: string[] = Array.isArray(primary.fallbackSecretRefs) ? primary.fallbackSecretRefs.filter((v: unknown): v is string => typeof v === 'string') : [];
  const hasKey = opts.live !== false && (await anyLlmKey(secretRef, fallbackSecretRefs));

  if (hasKey) {
    const res = await generateWithFailover({ secretRef, fallbackSecretRefs, purpose: 'fast', prompt: PROBE_PROMPT, json: true, maxOutputTokens: 1024, thinkingLevel: 'minimal', temperature: 0, timeoutMs: 12000, budgetMs: 16000 });
    if (res.ok) {
      const parsed = parseJsonReply<{ ok?: boolean; action?: string; mood?: string }>(res.text);
      const action = normalizeInobAction(parsed?.action);
      const animation = action ? GLB_CATALOG.actions[action] : undefined;
      Object.assign(summary, { keyVar: res.keyVar, model: res.model, latencyMs: res.latencyMs, failedOver: res.failedOver });
      if (parsed?.ok === true && action && animation && MOODS.includes(String(parsed.mood))) {
        Object.assign(summary, { connectivityMode: 'live_llm_verified', action, animation, mood: parsed.mood });
        return { errors, summary };
      }
      summary.note = 'Model replied but the JSON did not map to a valid action/mood; scripted fallback is used at play time.';
    } else {
      summary.note = `Live probe unavailable (${res.reason}); attempts: ${res.attempts.map((a) => `${a.keyVar}:${a.status}`).join(', ')}`;
    }
  } else {
    summary.note = 'No key configured for the primary NPC secretRef or its fallbacks; verifying scripted fallback.';
  }
  if (fallbackOk) {
    summary.connectivityMode = 'scripted_fallback_verified';
    summary.action = 'talk';
    summary.animation = GLB_CATALOG.actions.talk;
  } else {
    summary.connectivityMode = 'failed';
    errors.push({ gate: 'BRAIN_3D_PROBE', path: 'inobCharacters[0].scriptedFallbackTree', code: 'FALLBACK_TREE_TOO_SHORT', fix: 'Add at least 2 { intentKeyword, reply } entries so the NPC works offline.' });
  }
  return { errors, summary };
}
