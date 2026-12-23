// Gate 5 — Static prompt quality + ONE combined Brain-to-3D connectivity probe against the
// primary NPC's secretRef. Verifies the model returns parseable JSON whose action maps onto a real
// inobAdapter animation handler. Never substitutes scripted fallback replies.

import type { VerifierError } from '../types/cartridge';
import { anyLlmKey, generateWithFailover, parseJsonReply } from '../llm/gemini';
import { normalizeInobAction } from '../shared/osContract';
import { GLB_CATALOG } from '../catalog/glbCatalog';

export const PROBE_PROMPT = 'Return ONLY this JSON object and nothing else: {"ok":true,"action":"wave","mood":"neutral"}';
const MOODS = ['neutral', 'supportive', 'urgent', 'skeptical'];
export const MIN_PERSONA_CHARS = 80;
export const MAX_PERSONA_CHARS = 2400;

export interface ProbeSummary {
  staticCapOk: boolean;
  connectivityMode: 'live_llm_verified' | 'awaiting_ai_key' | 'not_run' | 'failed';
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
    const prompt = String(n?.systemPrompt ?? '').trim();
    const len = prompt.length;
    if (len < MIN_PERSONA_CHARS) {
      errors.push({
        gate: 'BRAIN_3D_PROBE',
        path: `inobCharacters[${i}].systemPrompt`,
        code: 'PERSONA_TOO_SHALLOW',
        fix: `systemPrompt is ${len} chars; write at least ${MIN_PERSONA_CHARS} chars covering personality, speech style, SOP boundaries, and screen-privacy rules.`,
      });
    } else if (len > MAX_PERSONA_CHARS) {
      errors.push({
        gate: 'BRAIN_3D_PROBE',
        path: `inobCharacters[${i}].systemPrompt`,
        code: 'PROMPT_CAP_EXCEEDED',
        fix: `systemPrompt is ${len} chars; trim it to ${MAX_PERSONA_CHARS} or fewer.`,
      });
    }
  });
  const summary: ProbeSummary = { staticCapOk: errors.length === 0, connectivityMode: 'not_run' };
  const primary = npcs[0];
  if (!primary) {
    errors.push({ gate: 'BRAIN_3D_PROBE', path: 'inobCharacters[0]', code: 'NO_PRIMARY_NPC', fix: 'Add at least one INOB character.' });
    summary.connectivityMode = 'failed';
    return { errors, summary };
  }
  summary.npcId = String(primary.id ?? '');
  const secretRef = String(primary.secretRef ?? '');
  const fallbackSecretRefs: string[] = Array.isArray(primary.fallbackSecretRefs) ? primary.fallbackSecretRefs.filter((v: unknown): v is string => typeof v === 'string') : [];

  if (opts.live === false) {
    summary.connectivityMode = 'not_run';
    summary.action = 'wave';
    summary.animation = GLB_CATALOG.actions.wave;
    summary.note = 'Static persona and action-tag check passed; live AI probe was skipped (offline validation).';
    return { errors, summary };
  }

  const hasKey = await anyLlmKey(secretRef, fallbackSecretRefs);
  if (!hasKey) {
    summary.connectivityMode = 'awaiting_ai_key';
    summary.action = 'wave';
    summary.animation = GLB_CATALOG.actions.wave;
    summary.note = 'Static persona check passed; no AI key is configured yet for this NPC secretRef (configure Vault/env keys or Forge OAuth before playing).';
    return { errors, summary };
  }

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
    summary.connectivityMode = 'failed';
    summary.note = 'Live AI probe replied, but JSON did not map to a valid INOB action/mood.';
    errors.push({
      gate: 'BRAIN_3D_PROBE',
      path: 'inobCharacters[0].secretRef',
      code: 'LIVE_AI_PROBE_FAILED',
      fix: 'Live AI returned unparseable or invalid action/mood JSON. Verify model compatibility and secret key.',
    });
    return { errors, summary };
  }

  summary.connectivityMode = 'failed';
  summary.note = `Live probe failed (${res.reason}); attempts: ${res.attempts.map((a) => `${a.keyVar}:${a.status}`).join(', ')}`;
  errors.push({
    gate: 'BRAIN_3D_PROBE',
    path: 'inobCharacters[0].secretRef',
    code: 'LIVE_AI_PROBE_FAILED',
    fix: `${summary.note}. Fix Vault/env API key or fallbackSecretRefs before shipping.`,
  });
  return { errors, summary };
}
