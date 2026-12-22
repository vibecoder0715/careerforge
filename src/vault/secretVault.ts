// Multi-Key Named Secret Variable Vault (zero exposure).
// Resolution order for a variable name:
//   (1) Forge encrypted KVS BYOK override   kvs.getSecret('vault:key:<VAR>')
//   (2) Encrypted Forge environment variable process.env.<VAR>  (forge variables set --encrypt)
//   (3) Local keypool.env (dev/testing only; opt-in via CAREERFORGE_ALLOW_KEYPOOL=1, server side, never VITE_*)
//   (4) null -> callers degrade to the deterministic CareerSim scripted fallback.
// AI agents and the browser only ever see { varName, provider, model, traits, configured }.

import fs from 'node:fs';
import path from 'node:path';
import { store } from '../storage/store';
import { findSecrets } from '../shared/secretPatterns';

export type SecretProvider = 'gemini' | 'openai' | 'elevenlabs' | 'tripo' | 'meshy' | 'custom';

export interface SecretSlot {
  varName: string;
  provider: SecretProvider;
  traits: string[];
  /** Built-in alias target: KEY_NPC_FAST -> KEY_1, KEY_EVALUATOR -> KEY_2. */
  aliasOf?: string;
  defaultModel?: string;
  builtIn: boolean;
}

export interface SecretMetadata {
  varName: string;
  provider: string;
  model: string;
  traits: string[];
  configured: boolean;
}

export const VAULT_RULE = 'Reference ONLY varName in secretRef fields. Never request, print, or embed raw API keys. Each element takes keys of its own capability (see elements). KEY_NPC_FAST resolves to KEY_1 and KEY_EVALUATOR resolves to KEY_2; KEY_1 and KEY_2 fail over to each other on HTTP 429/503, then fallbackSecretRefs are tried in order.';

/** What a provider's key can power. `custom` keys are stored but no built-in element calls them. */
export type Capability = 'llm' | 'tts' | 'glb';
export const PROVIDER_CAPABILITY: Record<SecretProvider, Capability | null> = {
  gemini: 'llm',
  openai: 'llm',
  elevenlabs: 'tts',
  tripo: 'glb',
  meshy: 'glb',
  custom: null,
};
export const KNOWN_PROVIDERS = ['gemini', 'openai', 'elevenlabs', 'tripo', 'meshy'] as const;
export const providersFor = (cap: Capability): SecretProvider[] =>
  (Object.keys(PROVIDER_CAPABILITY) as SecretProvider[]).filter((p) => PROVIDER_CAPABILITY[p] === cap);

/** Cartridge elements an agent can bind keys to, and the fields that carry the bindings. */
export const ELEMENTS: ReadonlyArray<{ element: string; capability: Capability; fields: string }> = [
  { element: 'npc_dialogue', capability: 'llm', fields: 'inobCharacters[].secretRef + fallbackSecretRefs[<=3]' },
  { element: 'evaluator', capability: 'llm', fields: 'evaluatorConfig.secretRef + fallbackSecretRefs[<=3]' },
  { element: 'character_voice', capability: 'tts', fields: 'inobCharacters[].ttsSecretRef + ttsFallbackSecretRefs[<=2]' },
  { element: 'asset_3d', capability: 'glb', fields: 'generate-realistic-3d-asset secretRef' },
];
export const MAX_LLM_FALLBACKS = 3;
export const MAX_TTS_FALLBACKS = 2;

export interface ElementBinding {
  element: string;
  fields: string;
  providers: string[];
  configured: string[];
  unset: string[];
}

// A model id is shown to agents, so it must never be (or contain) a key.
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\-]{1,59}$/;
export function validModelId(model: string): boolean {
  return MODEL_RE.test(model) && !findSecrets(model).length && !/[A-Za-z0-9]{28,}/.test(model);
}

export const BUILT_IN_SLOTS: SecretSlot[] = [
  { varName: 'KEY_1', provider: 'gemini', traits: ['npc_dialogue', 'low_latency'], builtIn: true, defaultModel: 'auto:gemini-fast' },
  { varName: 'KEY_2', provider: 'gemini', traits: ['rubric_grading', 'transcript_eval', 'failover'], builtIn: true, defaultModel: 'auto:gemini-eval' },
  { varName: 'KEY_NPC_FAST', provider: 'gemini', traits: ['npc_dialogue', 'low_latency'], aliasOf: 'KEY_1', builtIn: true, defaultModel: 'auto:gemini-fast' },
  { varName: 'KEY_EVALUATOR', provider: 'gemini', traits: ['rubric_grading', 'transcript_eval'], aliasOf: 'KEY_2', builtIn: true, defaultModel: 'auto:gemini-eval' },
  { varName: 'KEY_TTS_VOICE', provider: 'elevenlabs', traits: ['character_voice'], builtIn: true, defaultModel: 'eleven_turbo_v2_5' },
  { varName: 'KEY_3D_TRIPO', provider: 'tripo', traits: ['realistic_glb_gen'], builtIn: true, defaultModel: 'tripo-text-to-model' },
  { varName: 'KEY_3D_MESHY', provider: 'meshy', traits: ['realistic_glb_gen'], builtIn: true, defaultModel: 'meshy-text-to-3d' },
];

const FAILOVER_PAIRS: Record<string, string> = { KEY_1: 'KEY_2', KEY_2: 'KEY_1' };
export const VAR_NAME_RE = /^[A-Z][A-Z0-9_]{2,40}$/;
export const MAX_CUSTOM_SLOTS = 30;

interface VaultMeta {
  custom: SecretSlot[];
  /** Admin-pinned model per canonical variable (e.g. KEY_1 -> gemini-3.6-flash). */
  models?: Record<string, string>;
}

async function readMeta(): Promise<VaultMeta> {
  const meta = (await store().get<VaultMeta>('vault:meta')) ?? { custom: [] };
  return { custom: Array.isArray(meta.custom) ? meta.custom : [], models: meta.models && typeof meta.models === 'object' ? meta.models : {} };
}

/** The admin-pinned model for a variable, if any. Callers fall back to automatic selection. */
export async function pinnedModel(varName: string): Promise<string | undefined> {
  const m = (await readMeta()).models?.[canonicalVar(varName)];
  return typeof m === 'string' && validModelId(m) ? m : undefined;
}

/** Pin (or clear with null/empty) the model a variable uses. Metadata only; the key is untouched. */
export async function setVaultModel(rawName: string, rawModel: string | null | undefined): Promise<{ varName: string; model: string }> {
  const varName = String(rawName ?? '').trim().toUpperCase();
  if (!VAR_NAME_RE.test(varName)) throw new Error('Invalid variable name.');
  const slot = await getSlot(varName);
  if (!slot) throw new Error(`${varName} is not a declared variable.`);
  if (!PROVIDER_CAPABILITY[slot.provider]) throw new Error(`${varName} is a custom key; no built-in element calls it, so it has no model.`);
  const model = String(rawModel ?? '').trim();
  if (model && !validModelId(model)) throw new Error('Model id must be 2-60 characters (letters, digits, . _ : -) and must not be a key.');
  const meta = await readMeta();
  const models = { ...(meta.models ?? {}) };
  if (model) models[canonicalVar(varName)] = model;
  else delete models[canonicalVar(varName)];
  await store().set('vault:meta', { ...meta, models });
  return { varName, model: model || slot.defaultModel || 'auto' };
}

export async function allSlots(): Promise<SecretSlot[]> {
  const meta = await readMeta();
  const names = new Set(BUILT_IN_SLOTS.map((s) => s.varName));
  return [...BUILT_IN_SLOTS, ...meta.custom.filter((c) => !names.has(c.varName))];
}

export async function getSlot(varName: string): Promise<SecretSlot | undefined> {
  return (await allSlots()).find((s) => s.varName === varName);
}

export async function isDeclaredVar(varName: string): Promise<boolean> {
  return !!(await getSlot(varName));
}

export function canonicalVar(varName: string): string {
  return BUILT_IN_SLOTS.find((s) => s.varName === varName)?.aliasOf ?? varName;
}

export function failoverPartner(varName: string): string | null {
  return FAILOVER_PAIRS[canonicalVar(varName)] ?? null;
}

// ── Dev keypool (keypool.env) ────────────────────────────────────────────────────────────────────
let keypoolCache: Record<string, string> | null = null;
function keypool(): Record<string, string> {
  if (process.env.CAREERFORGE_ALLOW_KEYPOOL !== '1') return {};
  if (keypoolCache) return keypoolCache;
  const candidates = [process.env.CAREERFORGE_KEYPOOL_PATH, path.resolve(process.cwd(), '../keypool.env'), path.resolve(process.cwd(), 'keypool.env')].filter(Boolean) as string[];
  keypoolCache = {};
  for (const file of candidates) {
    try {
      if (!fs.existsSync(file)) continue;
      for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
        if (!m) continue;
        const value = m[2]!.trim().replace(/^['"]|['"]$/g, '');
        if (value) keypoolCache[m[1]!] = value;
      }
      break;
    } catch {
      // unreadable keypool: treat as absent
    }
  }
  return keypoolCache;
}
export function resetKeypoolCacheForTests(): void {
  keypoolCache = null;
}

export interface ResolvedSecret {
  value: string;
  resolvedVar: string;
  source: 'kvs' | 'env' | 'keypool';
}

/** Server-side only. Never return the result of this function over a resolver or MCP action. */
export async function resolveSecret(varName: string): Promise<ResolvedSecret | null> {
  if (!VAR_NAME_RE.test(varName)) return null;
  const names = [varName, canonicalVar(varName)].filter((v, i, a) => a.indexOf(v) === i);
  for (const name of names) {
    try {
      const v = await store().getSecret<string>(`vault:key:${name}`);
      if (typeof v === 'string' && v.trim()) return { value: v.trim(), resolvedVar: name, source: 'kvs' };
    } catch {
      // KVS unavailable: continue down the chain
    }
  }
  for (const name of names) {
    const v = process.env[name];
    if (typeof v === 'string' && v.trim()) return { value: v.trim(), resolvedVar: name, source: 'env' };
  }
  const pool = keypool();
  for (const name of names) {
    const v = pool[name];
    if (v) return { value: v, resolvedVar: name, source: 'keypool' };
  }
  return null;
}

type ModelLookup = (varName: string, provider: string) => string | undefined;
let modelLookup: ModelLookup = () => undefined;
export function setModelLookup(fn: ModelLookup): void {
  modelLookup = fn;
}

/** list-secret-var-names: metadata only. */
export async function listSecretVarNames(): Promise<{ availableKeys: SecretMetadata[]; elements: ElementBinding[]; rule: string }> {
  const slots = await allSlots();
  const meta = await readMeta();
  const availableKeys: SecretMetadata[] = [];
  for (const s of slots) {
    const configured = !!(await resolveSecret(s.varName));
    const pinned = meta.models?.[canonicalVar(s.varName)];
    availableKeys.push({
      varName: s.varName,
      provider: s.provider,
      model: (pinned && validModelId(pinned) ? pinned : undefined) ?? modelLookup(canonicalVar(s.varName), s.provider) ?? s.defaultModel ?? 'n/a',
      traits: [...s.traits],
      configured,
    });
  }
  const elements: ElementBinding[] = ELEMENTS.map((e) => {
    const providers = providersFor(e.capability);
    const fit = availableKeys.filter((k) => providers.includes(k.provider as SecretProvider));
    return { element: e.element, fields: e.fields, providers, configured: fit.filter((k) => k.configured).map((k) => k.varName), unset: fit.filter((k) => !k.configured).map((k) => k.varName) };
  });
  return { availableKeys, elements, rule: VAULT_RULE };
}

export async function saveVaultSecret(input: { varName: string; value: string; provider?: string; traits?: string[]; model?: string }): Promise<SecretMetadata> {
  const varName = String(input.varName ?? '').trim().toUpperCase();
  if (!VAR_NAME_RE.test(varName)) throw new Error('Variable name must be 3-41 characters: A-Z, 0-9 and _ , starting with a letter.');
  const value = String(input.value ?? '').trim();
  if (value.length < 8 || value.length > 4096) throw new Error('Secret value must be 8-4096 characters.');
  const model = String(input.model ?? '').trim();
  if (model && (!validModelId(model) || model === value)) throw new Error('Model id must be 2-60 characters (letters, digits, . _ : -) and must not be a key.');
  const existing = await getSlot(varName);
  const knownProvider = (KNOWN_PROVIDERS as readonly string[]).includes(String(input.provider)) ? (input.provider as SecretProvider) : undefined;
  // A built-in slot's provider is fixed: an OpenAI key saved as KEY_1 would be sent to Google.
  if (existing?.builtIn && knownProvider && existing.provider !== knownProvider) {
    throw new Error(`${varName} is a built-in ${existing.provider} variable. Add a new variable name for a ${knownProvider} key.`);
  }
  if (existing && !existing.builtIn && knownProvider && existing.provider !== knownProvider) {
    // Re-saving a custom variable with an explicit provider corrects it and drops any stale model from the old vendor.
    const meta = await readMeta();
    meta.custom = meta.custom.map((c) => (c.varName === varName ? { ...c, provider: knownProvider } : c));
    if (meta.models) delete meta.models[varName];
    await store().set('vault:meta', meta);
  }
  if (!existing) {
    const provider = knownProvider ?? 'custom';
    const traits = (input.traits ?? []).map((t) => String(t).trim().toLowerCase().replace(/[^a-z0-9_]/g, '_')).filter(Boolean).slice(0, 8);
    const meta = await readMeta();
    if (meta.custom.length >= MAX_CUSTOM_SLOTS) {
      throw new Error(`Vault custom variable limit (${MAX_CUSTOM_SLOTS}) reached. Remove an unused custom variable first.`);
    }
    meta.custom.push({ varName, provider, traits: traits.length ? traits : ['custom'], builtIn: false });
    await store().set('vault:meta', meta);
  }
  // Store under the canonical name (KEY_NPC_FAST -> KEY_1) so resolution and failover find it.
  await store().setSecret(`vault:key:${canonicalVar(varName)}`, value);
  // An older build stored aliases under their own name; drop that copy so it can never shadow the new key.
  if (canonicalVar(varName) !== varName) await store().deleteSecret(`vault:key:${varName}`);
  const slot = (await getSlot(varName))!;
  if (model && PROVIDER_CAPABILITY[slot.provider]) await setVaultModel(varName, model);
  return { varName, provider: slot.provider, model: (await pinnedModel(varName)) ?? slot.defaultModel ?? 'n/a', traits: [...slot.traits], configured: true };
}

export async function deleteVaultSecret(rawName: string): Promise<{ varName: string; removed: boolean }> {
  const varName = String(rawName ?? '').trim().toUpperCase();
  if (!VAR_NAME_RE.test(varName)) throw new Error('Invalid variable name.');
  await store().deleteSecret(`vault:key:${canonicalVar(varName)}`);
  if (canonicalVar(varName) !== varName) await store().deleteSecret(`vault:key:${varName}`); // legacy alias-keyed value
  const meta = await readMeta();
  const before = meta.custom.length;
  meta.custom = meta.custom.filter((c) => c.varName !== varName);
  if (meta.custom.length !== before) {
    // A removed custom variable takes its pinned model with it.
    if (meta.models) delete meta.models[varName];
    await store().set('vault:meta', meta);
  }
  return { varName, removed: true };
}
