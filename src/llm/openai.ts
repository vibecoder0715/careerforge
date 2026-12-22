// OpenAI adapter for the shared LLM failover chain (Responses API, POST /v1/responses).
// - The key travels only in the Authorization header; errors carry status codes and model ids only.
// - store:false, so prompts and replies are not retained by OpenAI for later retrieval.
// - The model is picked once per key/purpose from GET /v1/models and cached in memory, unless the
//   Jira admin pinned one in the Vault. Safe fallback: DEFAULT_OPENAI_MODEL.
// - temperature is never sent: reasoning models (gpt-5+, o-series) reject it.

import type { Msg } from '../shared/inobCore';

export const OPENAI_API = 'https://api.openai.com/v1';
export const DEFAULT_OPENAI_MODEL = 'gpt-6-luna';
export type OpenAiPurpose = 'fast' | 'eval';

const PREFERENCES: Record<OpenAiPurpose, string[]> = {
  fast: ['gpt-6-luna', 'gpt-5.6-luna', 'gpt-5.4-mini', 'gpt-5-mini', 'gpt-4.1-mini', 'gpt-4o-mini'],
  eval: ['gpt-6.1-terra', 'gpt-5.6-terra', 'gpt-6-luna', 'gpt-5.6-luna', 'gpt-5-mini', 'gpt-4.1-mini'],
};
const NOT_TEXT = /(audio|realtime|tts|transcribe|whisper|image|dall-e|embedding|moderation|search|computer-use|deep-research|instruct|codex|babbage|davinci)/;
const MODEL_TTL_MS = 30 * 60 * 1000;
const FALLBACK_TTL_MS = 60 * 1000;
const modelCache = new Map<string, { model: string; at: number }>();
// Models that answered HTTP 400 to an optional field are remembered so later calls skip it.
const reasoningRejected = new Set<string>();
const jsonFormatRejected = new Set<string>();

export function clearOpenAiModelCache(): void {
  modelCache.clear();
  reasoningRejected.clear();
  jsonFormatRejected.clear();
}
export function getCachedOpenAiModel(varName: string, purpose: OpenAiPurpose): string | undefined {
  return modelCache.get(`${varName}:${purpose}`)?.model;
}

export const isReasoningModel = (model: string) => /^(gpt-(5|6|7|8|9)|o\d)/.test(model);

function pickModel(available: string[], purpose: OpenAiPurpose): string {
  for (const pref of PREFERENCES[purpose]) if (available.includes(pref)) return pref;
  // Newest GPT text models first (reverse lexical order puts gpt-6 before gpt-5), then o-series.
  const text = available.filter((m) => /^(gpt-|o\d)/.test(m) && !NOT_TEXT.test(m));
  const usable = [...text.filter((m) => m.startsWith('gpt-')).sort().reverse(), ...text.filter((m) => !m.startsWith('gpt-')).sort().reverse()];
  const cheap = usable.find((m) => /(luna|mini|nano)/.test(m));
  return (purpose === 'fast' ? cheap : undefined) ?? usable[0] ?? DEFAULT_OPENAI_MODEL;
}

export async function resolveOpenAiModel(fetchImpl: typeof fetch, apiKey: string, varName: string, purpose: OpenAiPurpose, force: boolean, maxWaitMs: number): Promise<string> {
  const cacheKey = `${varName}:${purpose}`;
  const hit = modelCache.get(cacheKey);
  if (hit && !force && Date.now() - hit.at < MODEL_TTL_MS) return hit.model;
  if (maxWaitMs < 1500) return hit?.model ?? DEFAULT_OPENAI_MODEL;
  try {
    const res = await fetchImpl(`${OPENAI_API}/models`, { headers: { authorization: `Bearer ${apiKey}` }, redirect: 'error', signal: AbortSignal.timeout(Math.floor(Math.min(6000, maxWaitMs))) });
    if (!res.ok) throw new Error(`ListModels HTTP ${res.status}`);
    const body = (await res.json()) as { data?: Array<{ id?: string }> };
    const available = (body.data ?? []).map((m) => String(m.id ?? '')).filter(Boolean);
    const model = available.length ? pickModel(available, purpose) : DEFAULT_OPENAI_MODEL;
    modelCache.set(cacheKey, { model, at: Date.now() });
    return model;
  } catch {
    modelCache.set(cacheKey, { model: DEFAULT_OPENAI_MODEL, at: Date.now() - MODEL_TTL_MS + FALLBACK_TTL_MS });
    return DEFAULT_OPENAI_MODEL;
  }
}

export interface OpenAiCall {
  messages: Msg[];
  system?: string;
  json?: boolean;
  maxOutputTokens: number;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  timeoutMs: number;
}

export interface OpenAiOutcome {
  status: number | 'network' | 'timeout' | 'empty';
  latencyMs: number;
  text?: string;
  /** HTTP 400 caused by an optional field (reasoning effort or JSON format), not by the key. */
  optionalRejected?: boolean;
}

function buildBody(model: string, call: OpenAiCall) {
  const system = [call.system, ...call.messages.filter((m) => m.role === 'system').map((m) => m.content)].filter(Boolean).join('\n\n');
  const useJson = call.json && !jsonFormatRejected.has(model);
  // The json_object format requires the word "JSON" somewhere in the input.
  const instructions = [system, call.json ? 'Reply with one JSON object only.' : ''].filter(Boolean).join('\n\n');
  const input = call.messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
  return {
    model,
    ...(instructions ? { instructions } : {}),
    input: input.length ? input : [{ role: 'user', content: '.' }],
    max_output_tokens: call.maxOutputTokens,
    store: false,
    ...(call.thinkingLevel && isReasoningModel(model) && !reasoningRejected.has(model) ? { reasoning: { effort: call.thinkingLevel } } : {}),
    ...(useJson ? { text: { format: { type: 'json_object' } } } : {}),
  };
}

export async function callOpenAiOnce(fetchImpl: typeof fetch, apiKey: string, model: string, call: OpenAiCall): Promise<OpenAiOutcome> {
  const started = Date.now();
  try {
    const res = await fetchImpl(`${OPENAI_API}/responses`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(buildBody(model, call)),
      signal: AbortSignal.timeout(Math.floor(call.timeoutMs)),
    });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      // Read only to tell an optional-field rejection from a bad key; never logged.
      let errText = '';
      if (res.status === 400) errText = await res.text().catch(() => '');
      else await res.body?.cancel().catch(() => undefined);
      let optionalRejected = false;
      if (res.status === 400 && /reasoning|effort/i.test(errText) && !reasoningRejected.has(model)) {
        reasoningRejected.add(model);
        optionalRejected = true;
      } else if (res.status === 400 && /text\.format|json_object|response_format/i.test(errText) && !jsonFormatRejected.has(model)) {
        jsonFormatRejected.add(model);
        optionalRejected = true;
      }
      return { status: res.status, latencyMs, optionalRejected };
    }
    const data = (await res.json()) as { output_text?: unknown; output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }> };
    const text = (
      typeof data.output_text === 'string'
        ? data.output_text
        : (data.output ?? [])
            .filter((o) => o?.type === 'message')
            .flatMap((o) => o.content ?? [])
            .filter((c) => c?.type === 'output_text')
            .map((c) => c.text ?? '')
            .join('')
    ).trim();
    return text ? { status: res.status, latencyMs, text } : { status: 'empty', latencyMs };
  } catch (e) {
    const name = (e as Error)?.name ?? '';
    return { status: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network', latencyMs: Date.now() - started };
  }
}
