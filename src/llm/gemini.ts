// Shared LLM client: Gemini (native) and OpenAI (./openai.ts) behind one failover chain.
// Chain per element: secretRef -> its built-in partner (KEY_1 <-> KEY_2) -> fallbackSecretRefs in
// order. Each key is called with its own provider's API, so a Gemini key never reaches OpenAI and
// vice versa. The chain moves on only for 429/503/network/timeout/missing key/wrong provider.
// - Gemini keys travel only in the x-goog-api-key header (Google's AQ.* auth keys reject Bearer auth).
// - The model is picked once per key/purpose from ListModels and cached in memory, so NPC turns
//   never pay an extra /models round-trip, unless the Jira admin pinned a model in the Vault.
//   Safe fallback: DEFAULT_GEMINI_MODEL / DEFAULT_OPENAI_MODEL.
// - Error messages never contain key material (only HTTP status codes and model ids).

import { MAX_LLM_FALLBACKS, PROVIDER_CAPABILITY, VAR_NAME_RE, canonicalVar, failoverPartner, getSlot, pinnedModel, resolveSecret, setModelLookup, type ResolvedSecret } from '../vault/secretVault';
import { redactSecrets } from '../shared/secretPatterns';
import type { Msg } from '../shared/inobCore';
import { callOpenAiOnce, clearOpenAiModelCache, getCachedOpenAiModel, resolveOpenAiModel, type OpenAiOutcome } from './openai';

export const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export type GeminiPurpose = 'fast' | 'eval';

const PREFERENCES: Record<GeminiPurpose, string[]> = {
  fast: ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-helium', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-2.5-flash-lite', 'gemini-2.5-flash'],
  // Measured 2026-12-22 on the rubric prompt: 3.8-flash ~3.8 s and flash-latest ~2.5 s; 3.6-flash
  // ~11 s and 4-neon ~12.5 s; helium timed out (>15 s). The 16 s evaluator budget needs the fast ones.
  eval: ['gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-helium', 'gemini-4-neon', 'gemini-2.5-flash'],
};
// Auto-picked models that timed out are skipped for a while, so the next call (or the failover
// partner) uses a fast model instead of losing its budget to the same slow one.
const SLOW_MODEL_TTL_MS = 15 * 60 * 1000;
const slowModels = new Map<string, number>();
const isSlow = (model: string) => (slowModels.get(model) ?? 0) > Date.now();
const MODEL_TTL_MS = 30 * 60 * 1000;
const modelCache = new Map<string, { model: string; at: number; source: 'listModels' | 'fallback' }>();
const availableCache = new Map<string, { models: string[]; at: number }>();

let fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args);
export function setFetchForTests(f: typeof fetch | null): void {
  fetchImpl = f ?? ((...args) => globalThis.fetch(...args));
}
export function clearModelCache(): void {
  modelCache.clear();
  availableCache.clear();
  thinkingRejected.clear();
  slowModels.clear();
  clearOpenAiModelCache();
}
export function getCachedModel(varName: string, purpose: GeminiPurpose = 'fast'): string | undefined {
  return modelCache.get(`${canonicalVar(varName)}:${purpose}`)?.model;
}
setModelLookup((varName, provider) => {
  const purpose: GeminiPurpose = varName === 'KEY_2' ? 'eval' : 'fast';
  if (provider === 'gemini') return getCachedModel(varName, purpose);
  if (provider === 'openai') return getCachedOpenAiModel(varName, purpose) ?? getCachedOpenAiModel(varName, purpose === 'fast' ? 'eval' : 'fast');
  return undefined;
});

function pickModel(available: string[], purpose: GeminiPurpose): string {
  const healthy = available.filter((m) => !isSlow(m));
  const pool = healthy.length ? healthy : available;
  for (const pref of PREFERENCES[purpose]) if (pool.includes(pref)) return pref;
  const usable = pool.filter((m) => /flash|helium|neon|carbon/.test(m) && !/tts|image|live|embed|audio|vision|preview-tts|translate/.test(m));
  return usable.find((m) => /flash-lite/.test(m)) ?? usable.find((m) => /flash/.test(m)) ?? usable[0] ?? DEFAULT_GEMINI_MODEL;
}

export async function resolveGeminiModel(apiKey: string, varName: string, purpose: GeminiPurpose, force = false, maxWaitMs = 6000): Promise<string> {
  const canonical = canonicalVar(varName);
  const cacheKey = `${canonical}:${purpose}`;
  const hit = modelCache.get(cacheKey);
  if (hit && !force && Date.now() - hit.at < MODEL_TTL_MS && !isSlow(hit.model)) return hit.model;
  const availHit = availableCache.get(canonical);
  if (!force && availHit && Date.now() - availHit.at < MODEL_TTL_MS) {
    const picked = pickModel(availHit.models, purpose);
    modelCache.set(cacheKey, { model: picked, at: availHit.at, source: 'listModels' });
    return picked;
  }
  // Not enough time left in this invocation for a ListModels round-trip: use the default now
  // (not cached), so a later call with more time can still pick the best model.
  if (maxWaitMs < MIN_ATTEMPT_MS) return hit?.model ?? DEFAULT_GEMINI_MODEL;
  try {
    const res = await fetchImpl(`${GEMINI_API}/models?pageSize=1000`, { headers: { 'x-goog-api-key': apiKey }, signal: AbortSignal.timeout(Math.floor(Math.min(6000, maxWaitMs))) });
    if (!res.ok) throw new Error(`ListModels HTTP ${res.status}`);
    const body = (await res.json()) as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> };
    const available = (body.models ?? [])
      .filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
      .map((m) => String(m.name ?? '').replace(/^models\//, ''))
      .filter(Boolean);
    if (available.length) availableCache.set(canonical, { models: available, at: Date.now() });
    const model = available.length ? pickModel(available, purpose) : DEFAULT_GEMINI_MODEL;
    modelCache.set(cacheKey, { model, at: Date.now(), source: available.length ? 'listModels' : 'fallback' });
    return model;
  } catch {
    // Short-lived: retry ListModels after a minute instead of pinning the default for 30 minutes.
    modelCache.set(cacheKey, { model: DEFAULT_GEMINI_MODEL, at: Date.now() - MODEL_TTL_MS + FALLBACK_TTL_MS, source: 'fallback' });
    return DEFAULT_GEMINI_MODEL;
  }
}
const FALLBACK_TTL_MS = 60 * 1000;

export interface GeminiAttempt {
  keyVar: string;
  status: number | 'no_key' | 'network' | 'timeout' | 'empty' | 'wrong_provider';
  /** Which API served this attempt (gemini or openai). */
  provider?: string;
  model?: string;
  latencyMs?: number;
  /** HTTP 400 caused by the thinkingConfig field (not by the key or the prompt). */
  thinkingRejected?: boolean;
}
export type GeminiResult =
  | { ok: true; text: string; model: string; keyVar: string; latencyMs: number; failedOver: boolean; attempts: GeminiAttempt[] }
  | { ok: false; reason: string; attempts: GeminiAttempt[] };

export interface GeminiRequest {
  secretRef: string;
  /** Extra Vault variables (any LLM provider) tried in order after secretRef and its partner. */
  fallbackSecretRefs?: readonly string[];
  purpose?: GeminiPurpose;
  system?: string;
  messages?: Msg[];
  prompt?: string;
  json?: boolean;
  maxOutputTokens?: number;
  temperature?: number;
  /**
   * Thinking depth for Gemini 3+ / Helium-class models. Thinking tokens count against
   * maxOutputTokens, so long JSON replies (the evaluator) set 'low' to avoid MAX_TOKENS cut-offs.
   * Not sent to gemini-2.x models; if a model rejects it (HTTP 400) the call is retried once without.
   */
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  /** Per-attempt timeout. */
  timeoutMs?: number;
  /** Total wall-clock budget for every attempt including failover (Forge resolvers stop at ~25 s). */
  budgetMs?: number;
}

const MIN_ATTEMPT_MS = 1500;
type Deadline = { at: number };
const remaining = (d: Deadline) => d.at - Date.now();

const FAILOVER_STATUSES = new Set<GeminiAttempt['status']>([429, 500, 502, 503, 504, 529, 'network', 'timeout', 'no_key', 'wrong_provider']);

/** Ordered, de-duplicated key chain for one element: primary, its partner, then fallbacks. */
export function llmChain(secretRef: string, fallbacks?: readonly unknown[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v !== 'string' || !VAR_NAME_RE.test(v)) return;
    const c = canonicalVar(v);
    if (seen.has(c)) return;
    seen.add(c);
    out.push(v);
  };
  add(secretRef);
  const partner = typeof secretRef === 'string' ? failoverPartner(secretRef) : null;
  if (partner) add(partner);
  for (const f of Array.isArray(fallbacks) ? fallbacks.slice(0, MAX_LLM_FALLBACKS) : []) add(f);
  return out;
}

/** True when any key in the element's chain has a value (so a live call is worth trying). */
export async function anyLlmKey(secretRef: string, fallbacks?: readonly unknown[]): Promise<boolean> {
  for (const v of llmChain(secretRef, fallbacks)) {
    const slot = await getSlot(v);
    if (!slot || PROVIDER_CAPABILITY[slot.provider] !== 'llm') continue;
    if (await resolveSecret(v)) return true;
  }
  return false;
}

function toContents(req: GeminiRequest): { contents: unknown[]; systemInstruction?: unknown } {
  const msgs = req.messages ?? [{ role: 'user', content: req.prompt ?? '' } as Msg];
  const system = [req.system, ...msgs.filter((m) => m.role === 'system').map((m) => m.content)].filter(Boolean).join('\n\n');
  const contents = msgs
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  return { contents, ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}) };
}

// Models that answered HTTP 400 to a thinkingConfig are remembered so later calls skip it.
const thinkingRejected = new Set<string>();
export const supportsThinkingLevel = (model: string) => !/^gemini-(1|2)\./.test(model) && !thinkingRejected.has(model);

async function callOnce(apiKey: string, keyVar: string, model: string, req: GeminiRequest, deadline: Deadline, withThinking = true): Promise<{ attempt: GeminiAttempt; text?: string }> {
  const started = Date.now();
  const timeout = Math.min(req.timeoutMs ?? 15000, remaining(deadline));
  if (timeout < MIN_ATTEMPT_MS) return { attempt: { keyVar, status: 'timeout', model, latencyMs: 0 } };
  const thinking = withThinking && req.thinkingLevel && supportsThinkingLevel(model) ? { thinkingConfig: { thinkingLevel: req.thinkingLevel } } : {};
  const body = {
    ...toContents(req),
    generationConfig: {
      maxOutputTokens: req.maxOutputTokens ?? 512,
      temperature: req.temperature ?? 0.6,
      ...(req.json ? { responseMimeType: 'application/json' } : {}),
      ...thinking,
    },
  };
  try {
    const res = await fetchImpl(`${GEMINI_API}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Math.floor(timeout)),
    });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      // Body is read only to tell a thinkingConfig rejection from a bad key; it is never logged.
      const errText = await res.text().catch(() => '');
      return { attempt: { keyVar, status: res.status, model, latencyMs, ...(res.status === 400 && /thinking/i.test(errText) ? { thinkingRejected: true } : {}) } };
    }
    const data = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> };
    const text = (data.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim();
    if (!text) return { attempt: { keyVar, status: 'empty', model, latencyMs } };
    return { attempt: { keyVar, status: res.status, model, latencyMs }, text };
  } catch (e) {
    const name = (e as Error)?.name ?? '';
    return { attempt: { keyVar, status: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network', model, latencyMs: Date.now() - started } };
  }
}

type KeyHit = { text: string; model: string; latencyMs: number; keyVar: string };

async function tryKey(varName: string, req: GeminiRequest, attempts: GeminiAttempt[], deadline: Deadline): Promise<KeyHit | null> {
  // Only LLM keys are called, each with its own provider's API (never a TTS, 3D or custom key).
  const slot = await getSlot(varName);
  // An undeclared name (e.g. a deleted custom variable whose env value remains) has no known
  // provider, so its value is never sent anywhere.
  if (!slot) {
    attempts.push({ keyVar: varName, status: 'no_key' });
    return null;
  }
  const provider = slot.provider;
  if (PROVIDER_CAPABILITY[provider] !== 'llm') {
    attempts.push({ keyVar: varName, status: 'wrong_provider', provider });
    return null;
  }
  const secret = await resolveSecret(varName);
  if (!secret) {
    attempts.push({ keyVar: canonicalVar(varName), status: 'no_key', provider });
    return null;
  }
  const pinned = await pinnedModel(varName);
  return provider === 'openai' ? tryOpenAi(secret, pinned, req, attempts, deadline) : tryGemini(secret, pinned, req, attempts, deadline);
}

async function tryGemini(secret: ResolvedSecret, pinned: string | undefined, req: GeminiRequest, attempts: GeminiAttempt[], deadline: Deadline): Promise<KeyHit | null> {
  const purpose = req.purpose ?? 'fast';
  const log = (a: GeminiAttempt) => attempts.push({ ...a, provider: 'gemini' });
  // ListModels may use at most a third of what is left, so the generation call keeps most of it.
  let model = pinned ?? (await resolveGeminiModel(secret.value, secret.resolvedVar, purpose, false, remaining(deadline) / 3));
  if (!pinned && isSlow(model)) {
    const availHit = availableCache.get(canonicalVar(secret.resolvedVar));
    model = availHit?.models.length ? pickModel(availHit.models, purpose) : DEFAULT_GEMINI_MODEL;
  }
  let { attempt, text } = await callOnce(secret.value, secret.resolvedVar, model, req, deadline);
  log(attempt);
  // A pinned model is the admin's choice and is never demoted.
  if ((attempt.status === 'timeout' || attempt.status === 503 || attempt.status === 529) && !pinned && model !== DEFAULT_GEMINI_MODEL) slowModels.set(model, Date.now() + SLOW_MODEL_TTL_MS);
  if (attempt.status === 400 && attempt.thinkingRejected && req.thinkingLevel && supportsThinkingLevel(model)) {
    // This model does not accept thinkingConfig (or this level): remember it and retry once without.
    thinkingRejected.add(model);
    ({ attempt, text } = await callOnce(secret.value, secret.resolvedVar, model, req, deadline, false));
    log(attempt);
  }
  if (attempt.status === 404) {
    // Pinned or cached model was retired: refresh the list once and retry on the same key.
    model = await resolveGeminiModel(secret.value, secret.resolvedVar, purpose, true, remaining(deadline) / 3);
    ({ attempt, text } = await callOnce(secret.value, secret.resolvedVar, model, req, deadline));
    log(attempt);
  }
  return text ? { text, model, latencyMs: attempt.latencyMs ?? 0, keyVar: secret.resolvedVar } : null;
}

async function tryOpenAi(secret: ResolvedSecret, pinned: string | undefined, req: GeminiRequest, attempts: GeminiAttempt[], deadline: Deadline): Promise<KeyHit | null> {
  const purpose = req.purpose ?? 'fast';
  let model = pinned ?? (await resolveOpenAiModel(fetchImpl, secret.value, secret.resolvedVar, purpose, false, remaining(deadline) / 3));
  const messages = req.messages ?? [{ role: 'user', content: req.prompt ?? '' } as Msg];
  const run = async (): Promise<OpenAiOutcome> => {
    const timeoutMs = Math.min(req.timeoutMs ?? 15000, remaining(deadline));
    const out: OpenAiOutcome =
      timeoutMs < MIN_ATTEMPT_MS
        ? { status: 'timeout', latencyMs: 0 }
        : await callOpenAiOnce(fetchImpl, secret.value, model, { messages, system: req.system, json: req.json, maxOutputTokens: req.maxOutputTokens ?? 512, thinkingLevel: req.thinkingLevel, timeoutMs });
    attempts.push({ keyVar: secret.resolvedVar, status: out.status, provider: 'openai', model, latencyMs: out.latencyMs });
    return out;
  };
  let out = await run();
  // An optional field (reasoning effort, then JSON format) was rejected: each is dropped once.
  for (let i = 0; i < 2 && out.status === 400 && out.optionalRejected; i++) out = await run();
  if (out.status === 404) {
    model = await resolveOpenAiModel(fetchImpl, secret.value, secret.resolvedVar, purpose, true, remaining(deadline) / 3);
    out = await run();
  }
  return out.text ? { text: out.text, model, latencyMs: out.latencyMs, keyVar: secret.resolvedVar } : null;
}

/**
 * One LLM call over the element's key chain: secretRef, its partner (KEY_1 <-> KEY_2), then
 * fallbackSecretRefs. Moves to the next key only on 429/503/timeouts/network/missing key.
 */
export async function generateWithFailover(req: GeminiRequest): Promise<GeminiResult> {
  const attempts: GeminiAttempt[] = [];
  const deadline: Deadline = { at: Date.now() + (req.budgetMs ?? 2 * (req.timeoutMs ?? 15000) + 6000) };
  try {
    const chain = llmChain(req.secretRef, req.fallbackSecretRefs);
    for (let i = 0; i < chain.length; i++) {
      if (i > 0) {
        const last = attempts[attempts.length - 1];
        if (!last || !FAILOVER_STATUSES.has(last.status) || remaining(deadline) < MIN_ATTEMPT_MS) break;
      }
      const hit = await tryKey(chain[i]!, req, attempts, deadline);
      if (hit) return { ok: true, ...hit, failedOver: i > 0, attempts };
    }
    const reason = attempts.every((a) => a.status === 'no_key') ? 'NO_KEY_CONFIGURED' : attempts.some((a) => a.status === 429) ? 'RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE';
    return { ok: false, reason, attempts };
  } catch (e) {
    return { ok: false, reason: redactSecrets(`CLIENT_ERROR: ${(e as Error)?.message ?? e}`), attempts };
  }
}

/** Parses the first JSON object in a model reply (handles ```json fences). */
export function parseJsonReply<T = unknown>(text: string): T | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = (fenced ? fenced[1]! : text).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}
