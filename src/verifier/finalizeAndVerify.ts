// Automatic 5-gate verification pipeline (mandatory final build call). Collects EVERY error from
// every gate into ONE batched payload so an agent fixes all paths in a single pass.
//   Gate 1 SCHEMA · Gate 2 ASSET_INTEGRITY (+ hard secret-leak reject) · Gate 3 PII_RESCAN
//   Gate 4 DAG_VERIFIER · Gate 5 BRAIN_3D_PROBE

import { SimulationCartridgeSchema, formatIssuePath, type SimulationCartridge, type VerifierError } from '../types/cartridge';
import { GLB_CATALOG, generatedRegistry, isUsableGenerated, propHasScreen } from '../catalog/glbCatalog';
import { declaredVfsPaths, isWhitelistedEmbed } from '../shared/osContract';
import { findSecrets } from '../shared/secretPatterns';
import { rescanForPii } from '../privacy/piiRescanner';
import { countOccurrences } from '../shared/evaluation';
import { verifyTaskDag } from './dagVerifier';
import { runBrain3dProbe, type ProbeSummary } from './brain3dProbe';
import { validateColorPalette } from '../shared/colorPalette';
import { MAX_LLM_FALLBACKS, MAX_TTS_FALLBACKS, PROVIDER_CAPABILITY, listSecretVarNames, allSlots, providersFor, type Capability } from '../vault/secretVault';
import { newId, store } from '../storage/store';
import { appendFeed, type FeedVisibility } from '../mcp/feed';
import { compileFromIR } from '../compiler/irCompiler';
import { redactSecrets } from '../shared/secretPatterns';
import type { ScrubTelemetry, WorkflowIR } from '../privacy/piiScrubber';
import type { OsSkin } from '../types/cartridge';

type Loose = Record<string, any>;
export const GATE_NAMES = ['SCHEMA', 'ASSET_INTEGRITY', 'PII_RESCAN', 'DAG_VERIFIER', 'BRAIN_3D_PROBE'] as const;

export interface GateStatus {
  gate: number;
  name: (typeof GATE_NAMES)[number];
  status: 'PASS' | 'FAIL' | 'SKIPPED';
  errorCount: number;
}
export interface CartridgeIndexEntry {
  id: string;
  title: string;
  domainPack: string;
  skin: string;
  roomGlbId: string;
  colorPalette?: { primary: string; secondary: string; accent: string };
  gradingMode: string;
  sourceIssueKeys: string[];
  draftId: string;
  createdAt: number;
  origin: 'compiled' | 'sample' | 'template';
  /** Atlassian account that built it; another account cannot overwrite it. */
  ownerAccountId?: string;
  /** Jira project the draft was harvested from (server-side, not the agent-supplied cartridge field). */
  sourceJiraProject?: string;
  /** 'demo' = built from the Sample Enterprise Workspace, so it holds no Jira data. */
  sourceKind?: 'jira' | 'demo';
}

/** Hard input cap in UTF-8 bytes: keeps every stored value well under the 240 KiB Forge KVS limit. */
export const MAX_CARTRIDGE_BYTES = 200 * 1024;
const MAX_INDEX_ENTRIES = 150;
const MAX_INDEX_BYTES = 150 * 1024;
const utf8Bytes = (s: string) => Buffer.byteLength(s, 'utf8');
const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
const MAX_RETURNED_ERRORS = 60;
const MAX_FIX_CHARS = 300;
export type FinalizeResult =
  | { status: 'PASS'; cartridgeId: string; warnings: string[]; cartridge?: SimulationCartridge; verificationSummary: { gates: GateStatus[]; probe: ProbeSummary }; telemetry: ScrubTelemetry | null }
  | { status: 'FAILED'; errorCount: number; errors: VerifierError[]; gates: GateStatus[]; probe?: ProbeSummary };

function walkStrings(value: unknown, path: string, visit: (s: string, p: string) => void): void {
  if (typeof value === 'string') visit(value, path || '(root)');
  else if (Array.isArray(value)) value.forEach((v, i) => walkStrings(v, `${path}[${i}]`, visit));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walkStrings(v, path ? `${path}.${k}` : k, visit);
}

export async function checkAssetIntegrity(cartridge: unknown): Promise<VerifierError[]> {
  const c = (cartridge ?? {}) as Loose;
  const errors: VerifierError[] = [];
  const e = (path: string, code: string, fix: string) => errors.push({ gate: 'ASSET_INTEGRITY', path, code, fix });
  const generated = (await generatedRegistry()).filter((g) => isUsableGenerated(g));
  const genProps = new Set(generated.filter((g) => g.category === 'prop').map((g) => g.glbModelId));
  const genChars = new Set(generated.filter((g) => g.category === 'character').map((g) => g.glbModelId));
  const roomId = String(c.world?.roomGlbId ?? '');
  const room = GLB_CATALOG.rooms[roomId];
  if (!room) e('world.roomGlbId', 'INVALID_ROOM', `Unknown room '${roomId}'. Valid rooms: ${Object.keys(GLB_CATALOG.rooms).join(', ')}.`);
  const props: unknown[] = Array.isArray(c.world?.activePropIds) ? c.world.activePropIds : [];
  props.forEach((p, i) => {
    const id = String(p);
    if (!GLB_CATALOG.props[id] && !genProps.has(id)) e(`world.activePropIds[${i}]`, 'INVALID_PROP', `Unknown prop '${id}'. Call list-realistic-glb-catalog with category=props.`);
  });
  const layout = Array.isArray(c.world?.propLayout) ? c.world.propLayout : [];
  const placed = new Set<string>();
  layout.forEach((item: Loose, i: number) => {
    const id = String(item?.id ?? '');
    if (!props.includes(id) || placed.has(id)) e('world.propLayout[' + i + ']', 'INVALID_PROP_LAYOUT', 'Place each active prop at most once.');
    placed.add(id);
  });
  const screen = String(c.world?.screenMountPropId ?? '');
  if (!props.map(String).includes(screen)) e('world.screenMountPropId', 'INVALID_SCREEN_MOUNT', `screenMountPropId '${screen}' must also be listed in world.activePropIds.`);
  else if (GLB_CATALOG.props[screen] && !propHasScreen(screen)) {
    const screens = props.map(String).filter(propHasScreen);
    e('world.screenMountPropId', 'INVALID_SCREEN_MOUNT', `Prop '${screen}' has no screen surface. Use one of: ${screens.join(', ') || 'desk_laptop, boardroom_projector'}.`);
  }
  const anchors = room ? Object.keys(room.anchors) : [];
  const npcs: Loose[] = Array.isArray(c.inobCharacters) ? c.inobCharacters : [];
  npcs.forEach((n, i) => {
    const model = String(n?.glbModelId ?? '');
    if (!GLB_CATALOG.characters[model] && !genChars.has(model)) e(`inobCharacters[${i}].glbModelId`, 'INVALID_CHARACTER_MODEL', `Unknown character '${model}'. Valid: ${Object.keys(GLB_CATALOG.characters).join(', ')}.`);
    const anchor = String(n?.anchorId ?? '');
    if (room && !anchors.includes(anchor)) e(`inobCharacters[${i}].anchorId`, 'INVALID_ANCHOR', `Valid anchors for ${roomId}: [${anchors.map((a) => `'${a}'`).join(', ')}].`);
  });
  // Gate 2 always checks the evaluator key (a missing one is reported, not skipped).
  errors.push(...(await secretRefErrors(npcs, c.evaluatorConfig ?? {})));
  errors.push(...validateColorPalette(c.world, npcs).map((v) => ({ gate: 'ASSET_INTEGRITY' as const, ...v })));
  const embed = c.osProfile?.presentationDeck?.embedUrl;
  if (embed !== undefined && !isWhitelistedEmbed(String(embed))) e('osProfile.presentationDeck.embedUrl', 'NON_WHITELISTED_EMBED', 'Use an https URL on www.canva.com, canva.com, docs.google.com or view.officeapps.live.com, or omit embedUrl to use fallbackSlides.');
  const paths = new Set(declaredVfsPaths(c));
  (Array.isArray(c.osProfile?.seedEmails) ? c.osProfile.seedEmails : []).forEach((m: Loose, i: number) => {
    if (m?.attachmentPath !== undefined && !paths.has(String(m.attachmentPath))) e(`osProfile.seedEmails[${i}].attachmentPath`, 'INVALID_ATTACHMENT', `Attachment '${m.attachmentPath}' is not a declared VFS path.`);
  });
  // Hard secret-leak reject: no raw key may appear anywhere in the blueprint.
  walkStrings(c, '', (s, path) => {
    for (const hit of findSecrets(s)) e(path, 'RAW_SECRET_DETECTED', `Raw ${hit.name} found. Remove it and reference the key only by secretRef (e.g. KEY_NPC_FAST).`);
  });
  return errors;
}

/**
 * Every secretRef must be declared AND have the capability of the element that will call it, so a
 * key is never sent to the wrong vendor (e.g. a Gemini key as an ElevenLabs xi-api-key).
 * AI fields take gemini or openai keys; voice fields take elevenlabs keys. Shared by Gate 2 and
 * wire-inob-characters so staging and finalize apply the same rule.
 */
export async function secretRefErrors(npcs: Loose[], evaluatorConfig?: Loose): Promise<VerifierError[]> {
  const errors: VerifierError[] = [];
  const e = (path: string, code: string, fix: string) => errors.push({ gate: 'ASSET_INTEGRITY', path, code, fix });
  const slots = new Map((await allSlots()).map((s) => [s.varName, s]));
  const refs: Array<[string, unknown, Capability]> = [];
  const list = (path: string, value: unknown, cap: Capability, max: number) => {
    if (value === undefined) return;
    if (!Array.isArray(value)) return e(path, 'INVALID_SECRET_LIST', `${path} must be an array of up to ${max} Vault variable names.`);
    value.forEach((v, j) => refs.push([`${path}[${j}]`, v, cap]));
  };
  if (evaluatorConfig !== undefined) {
    refs.push(['evaluatorConfig.secretRef', evaluatorConfig?.secretRef, 'llm']);
    list('evaluatorConfig.fallbackSecretRefs', evaluatorConfig?.fallbackSecretRefs, 'llm', MAX_LLM_FALLBACKS);
  }
  npcs.forEach((n, i) => {
    refs.push([`inobCharacters[${i}].secretRef`, n?.secretRef, 'llm']);
    list(`inobCharacters[${i}].fallbackSecretRefs`, n?.fallbackSecretRefs, 'llm', MAX_LLM_FALLBACKS);
    if (n?.ttsSecretRef !== undefined) refs.push([`inobCharacters[${i}].ttsSecretRef`, n.ttsSecretRef, 'tts']);
    list(`inobCharacters[${i}].ttsFallbackSecretRefs`, n?.ttsFallbackSecretRefs, 'tts', MAX_TTS_FALLBACKS);
  });
  const an = (w: string) => (/^[aeiou]/i.test(w) ? 'an' : 'a');
  for (const [path, ref, cap] of refs) {
    const slot = typeof ref === 'string' ? slots.get(ref) : undefined;
    const providers = providersFor(cap);
    const fitting = [...slots.values()].filter((s) => providers.includes(s.provider)).map((s) => s.varName);
    if (!slot) e(path, 'UNKNOWN_SECRET_REF', `secretRef must be a declared Vault variable name. For this field use: ${fitting.join(', ') || 'none configured'}.`);
    else if (PROVIDER_CAPABILITY[slot.provider] !== cap) e(path, 'SECRET_PROVIDER_MISMATCH', `${slot.varName} is ${an(slot.provider)} ${slot.provider} key; this field needs ${an(providers[0] ?? '')} ${providers.join(' or ')} key: ${fitting.join(', ') || 'none configured'}.`);
  }
  return errors;
}

/** Staged slots written by configure-os-profile / wire-inob-characters (separate keys, no lost updates). */
export async function stagedSlots(draftId: string): Promise<{ draft: Loose | null; osProfile?: Loose; inobCharacters?: Loose[] }> {
  const [draft, os, inob] = await Promise.all([store().get<Loose>(`draft:${draftId}`), store().get<Loose>(`draft:${draftId}:os`), store().get<Loose[]>(`draft:${draftId}:inob`)]);
  return { draft: draft ?? null, osProfile: os ?? draft?.osProfile, inobCharacters: inob ?? draft?.inobCharacters };
}

// Patch named records in place. Other arrays (dependencies, slides, etc.) are explicit replacements.
const identity = new Map(Object.entries({ tasks: 'id', propLayout: 'id', vfsFiles: 'path', seedEmails: 'id', seedMiniJiraTickets: 'key', phoneAlerts: 'id', inobCharacters: 'id' }));
export function enhance(base: any, patch: any, field = ''): any {
  if (Array.isArray(patch)) {
    const key = identity.get(field);
    if (!key || !Array.isArray(base)) return patch;
    const result = [...base];
    const seen = new Set();
    for (const item of patch) {
      // Preserve duplicate inputs for the verifier instead of silently coalescing them.
      if (seen.has(item?.[key])) { result.push(item); continue; }
      seen.add(item?.[key]);
      const i = result.findIndex(x => x?.[key] === item?.[key]);
      if (i < 0) result.push(item);
      else result[i] = enhance(result[i], item);
    }
    return result;
  }
  if (!patch || typeof patch !== 'object') return patch;
  const result = { ...base };
  for (const [k, value] of Object.entries(patch)) {
    if (['__proto__', 'constructor', 'prototype'].includes(k)) continue;
    result[k] = enhance(base?.[k], value, k);
  }
  return result;
}

export function workCoverage(c: SimulationCartridge, ir: WorkflowIR): VerifierError[] {
  const errors: VerifierError[] = [];
  const missing = (path: string, code: string, value: string) =>
    errors.push({ gate: 'DAG_VERIFIER', path, code, fix: 'Include ' + value + ' from the scrubbed workflow in ' + path });
  const os = c.osProfile;
  const keys = new Set([...c.tasks.map(t => t.sourceIssueKey), ...os.seedMiniJiraTickets.map(t => t.key)]);
  for (const step of ir.steps) if (!/epic/i.test(step.type ?? '') && !keys.has(step.issueKey))
    missing('tasks[].sourceIssueKey or osProfile.seedMiniJiraTickets[].key', 'MISSING_ISSUE', step.issueKey);
  const basename = (path: string) => path.toLowerCase().split(/[\\/]/).pop();
  for (const name of ir.artifactsMentioned) if (!os.vfsFiles.some(f => basename(f.path) === basename(name)))
    missing('osProfile.vfsFiles', 'MISSING_ARTIFACT', name);
  const contacts = [...c.inobCharacters.map(n => n.aliasName), ...os.seedEmails.map(m => m.from), ...os.phoneAlerts.map(p => p.callerAlias)];
  for (const person of ir.stakeholders) {
    const alias = person.split(' (')[0]!;
    if (!contacts.some(s => s.includes(alias))) missing('inobCharacters, email senders or phone callers', 'MISSING_STAKEHOLDER', alias);
  }
  return errors;
}

/**
 * Build a full cartridge from a draft when the agent did not send one: the in-Jira compiler fills
 * world, tasks, evaluator and metadata from the aliased Workflow IR; staged slots override it.
 * Compiled task files and tickets are kept in the merged OS profile so the task graph stays valid.
 */
async function assembleFromDraft(draftId: string): Promise<Loose | null> {
  const { draft, osProfile, inobCharacters } = await stagedSlots(draftId);
  if (!draft) return null;
  const ir = draft.workflowIR as WorkflowIR | undefined;
  let base: Loose = { ...(draft.partial ?? {}) };
  if (ir) {
    try {
      const resources = await store().get<{ skin?: OsSkin }>('draft:' + draftId + ':resources');
      const skin = (osProfile?.skin as OsSkin | undefined) ?? resources?.skin;
      // A staged deck decides whether the compiler adds the live-pitch task.
      // No staged deck at all keeps the domain template's default.
      const includePitch = osProfile?.presentationDeck ? osProfile.presentationDeck.enabled === true : undefined;
      base = { ...compileFromIR(ir, { domainPack: String(draft.partial?.domainPack ?? ir.suggestedDomain), skin, includePitch }), ...base };
    } catch {
      // no work items: leave the missing slots for Gate 1 to report
    }
  }
  if (osProfile) {
    const apps = [...new Set([...(base.osProfile?.enabledApps ?? []), ...(osProfile.enabledApps ?? [])])];
    base.osProfile = enhance(base.osProfile, { ...osProfile, enabledApps: apps });
  }
  if (inobCharacters) base.inobCharacters = enhance(base.inobCharacters, inobCharacters, 'inobCharacters');
  return base;
}

/** Fill derivable defaults so a correct cartridge never fails on a field the agent cannot know. */
function applyDerivedDefaults(candidate: unknown): void {
  const c = candidate as Loose;
  if (!c || typeof c !== 'object' || !c.world || typeof c.world !== 'object') return;
  const props: string[] = Array.isArray(c.world.activePropIds) ? c.world.activePropIds.map(String) : [];
  if (!c.world.screenMountPropId || !props.includes(String(c.world.screenMountPropId))) {
    const screen = props.find((p) => propHasScreen(p));
    if (screen && !c.world.screenMountPropId) c.world.screenMountPropId = screen;
  }
}

const clipFix = (e: VerifierError): VerifierError => ({ ...e, path: e.path.slice(0, 160), fix: redactSecrets(e.fix).slice(0, MAX_FIX_CHARS) });
const arrLen = (v: unknown) => (Array.isArray(v) ? v.length : 0);

export interface FinalizeOptions {
  expectedDomain?: string;
  exportCartridge?: boolean;
  liveProbe?: boolean;
  /** Save the cartridge and its index entry (compiled builds). */
  persist?: boolean;
  /** Record the run in verify:latest and the execution feed (defaults to persist). */
  record?: boolean;
  origin?: CartridgeIndexEntry['origin'];
  ownerAccountId?: string;
}

export async function finalizeAndVerify(input: { draftId?: string; patch?: unknown; cartridgeJson?: unknown; cartridge?: unknown }, opts: FinalizeOptions = {}): Promise<FinalizeResult> {
  const draftId = String(input.draftId ?? '').trim();
  const record = opts.record ?? opts.persist !== false;
  const draftRecord = draftId ? await store().get<Loose>(`draft:${draftId}`) : undefined;
  const userContent = (Array.isArray(draftRecord?.workflowIR?.supplementalNotes) && draftRecord.workflowIR.supplementalNotes.length > 0) || input.cartridge === undefined;
  const draftSourceKind: 'jira' | 'demo' | undefined = draftRecord?.source === 'jira' ? 'jira' : draftRecord?.source === 'demo' && !userContent ? 'demo' : undefined;
  const draftProject = draftSourceKind === 'jira' && typeof draftRecord?.workflowIR?.sourceProjectKey === 'string' ? String(draftRecord.workflowIR.sourceProjectKey).slice(0, 40) : undefined;
  const feedVis: FeedVisibility =
    opts.origin === 'sample' || opts.origin === 'template' || draftSourceKind === 'demo'
      ? {}
      : draftRecord || opts.ownerAccountId
        ? {
            restricted: true,
            ...(opts.ownerAccountId ? { ownerAccountId: opts.ownerAccountId } : draftRecord?.ownerAccountId ? { ownerAccountId: String(draftRecord.ownerAccountId) } : {}),
            ...(draftProject ? { sourceJiraProject: draftProject } : {}),
          }
        : {};
  const saveLatestVerification = async (payload: Record<string, unknown>) => {
    const tagged = { ...payload, ...feedVis };
    await store().set('verify:latest', tagged);
    if (opts.ownerAccountId && !opts.ownerAccountId.startsWith('unknown')) await store().set(`verify:latest:${opts.ownerAccountId}`, tagged);
  };
  const fail1 = async (code: string, fix: string): Promise<FinalizeResult> => {
    const errors: VerifierError[] = [{ gate: 'SCHEMA', path: '(root)', code, fix }];
    if (record) await appendFeed({ kind: 'verifier', title: `finalize-and-verify FAILED (${code})`, status: 'error', draftId, ...feedVis });
    // Gates 2-5 never ran: report them as SKIPPED, not as passed.
    return { status: 'FAILED', errorCount: 1, errors, gates: GATE_NAMES.map((name, i) => ({ gate: i + 1, name, status: i === 0 ? 'FAIL' : 'SKIPPED', errorCount: i === 0 ? 1 : 0 })) };
  };
  let candidate: unknown = input.cartridge;
  const rawJson = input.cartridgeJson;
  if (rawJson !== undefined && rawJson !== null && rawJson !== '') {
    if (typeof rawJson === 'object') candidate = rawJson;
    else {
      const text = String(rawJson);
      const bytes = utf8Bytes(text);
      if (bytes > MAX_CARTRIDGE_BYTES) return fail1('PAYLOAD_TOO_LARGE', `cartridgeJson is ${kb(bytes)} (UTF-8); the limit is ${kb(MAX_CARTRIDGE_BYTES)}. A cartridge is normally 5-15 KB.`);
      if (text.trim()) {
        try {
          candidate = JSON.parse(text);
        } catch (e) {
          return fail1('INVALID_JSON', `cartridgeJson is not valid JSON: ${String((e as Error).message).slice(0, 120)}`);
        }
      }
    }
  }
  if (candidate === undefined && draftId) candidate = await assembleFromDraft(draftId);
  else if (candidate && typeof candidate === 'object' && draftId) {
    // Agent sent a cartridge: fill slots it left out from what it staged earlier.
    const staged = await stagedSlots(draftId);
    const c = candidate as Loose;
    if (c.osProfile === undefined && staged.osProfile) c.osProfile = staged.osProfile;
    if (c.inobCharacters === undefined && staged.inobCharacters) c.inobCharacters = staged.inobCharacters;
  }
  if (candidate === undefined || candidate === null || typeof candidate !== 'object') candidate = {};
  if (input.patch) candidate = enhance(candidate, input.patch);
  applyDerivedDefaults(candidate);
  // Resolve built-in defaults against this installation. Keep explicitly selected custom refs.
  if (draftRecord && (input.cartridge !== undefined || !rawJson)) {
    const c = candidate as Loose;
    const { elements } = await listSecretVarNames();
    const defaults = (id: string) => elements.find(e => e.element === id)?.configured ?? [];
    const bind = (x: Loose, ref: string, element: string) => {
      const available = defaults(element);
      if (x?.secretRef === ref && available.length && !available.includes(ref)) x.secretRef = available[0];
    };
    bind(c.evaluatorConfig, 'KEY_EVALUATOR', 'evaluator');
    for (const n of Array.isArray(c.inobCharacters) ? c.inobCharacters : []) {
      bind(n, 'KEY_NPC_FAST', 'npc_dialogue');
      const voice = defaults('character_voice')[0];
      if (n && typeof n === 'object' && voice && !n.ttsSecretRef) n.ttsSecretRef = voice;
    }
  }
  // Checked before any gate, so no paid live probe runs on a cartridge KVS could not store.
  const candidateBytes = utf8Bytes(JSON.stringify(candidate));
  if (candidateBytes > MAX_CARTRIDGE_BYTES) return fail1('PAYLOAD_TOO_LARGE', `The cartridge is ${kb(candidateBytes)} (UTF-8); the limit is ${kb(MAX_CARTRIDGE_BYTES)}. Shorten VFS file contents and email bodies.`);
  const loose = candidate as Loose;
  if (arrLen(loose.tasks) > 36 || arrLen(loose.inobCharacters) > 12) return fail1('PAYLOAD_TOO_LARGE', 'Use 2-36 tasks and 1-6 inobCharacters.');

  const gate1: VerifierError[] = [];
  const parsed = SimulationCartridgeSchema.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) gate1.push({ gate: 'SCHEMA', path: formatIssuePath(issue.path), code: `ZOD_${String(issue.code).toUpperCase()}`, fix: issue.message });
  }
  const subject: unknown = parsed.success ? parsed.data : candidate;
  const json = JSON.stringify(subject);
  const gate2 = await checkAssetIntegrity(subject);
  const gate3: VerifierError[] = (await rescanForPii(json, draftId || undefined)).map((l) => ({
    gate: 'PII_RESCAN',
    path: l.path,
    code: 'PII_LEAK',
    fix: `A raw ${l.type} (${l.maskedPreview}) leaked into the cartridge. Replace it with its typed alias from the Workflow IR.`,
  }));
  const gate4 = verifyTaskDag(subject);
  const warnings: string[] = [];
  if (parsed.success) {
    const c = parsed.data;
    if (opts.expectedDomain && c.domainPack !== opts.expectedDomain)
      gate4.push({ gate: 'DAG_VERIFIER', path: 'domainPack', code: 'DOMAIN_MISMATCH', fix: 'Load the matching domain on this draft or use ' + opts.expectedDomain });
    if (draftRecord?.workflowIR) gate4.push(...workCoverage(c, draftRecord.workflowIR));
    const os = c.osProfile;
    if (os.initialOpenApp && !os.enabledApps.includes(os.initialOpenApp))
      gate4.push({ gate: 'DAG_VERIFIER', path: 'osProfile.initialOpenApp', code: 'DISABLED_INITIAL_APP', fix: 'Enable the startup app or choose an enabled app.' });
    c.tasks.forEach(({ completionPredicate: p }, i) => {
      if (!p.stateKey.startsWith('vfs:') || p.operator !== 'contains') return;
      const file = os.vfsFiles.find(f => f.path === p.stateKey.slice(4));
      const count = countOccurrences(file?.content ?? '', String(p.expectedValue));
      if (count) warnings.push('tasks[' + i + '] ' + p.stateKey + ' already contains the target ' + count + ' time(s). Choose a new deliverable or require a new line containing the target.');
    });
  }
  const earlierClean = gate1.length + gate2.length + gate3.length + gate4.length === 0;
  const probe = await runBrain3dProbe(subject, { live: earlierClean && opts.liveProbe !== false });
  if (!earlierClean && probe.summary.connectivityMode === 'not_run') probe.summary.note = 'Live probe deferred until gates 1-4 pass (saves tokens).';
  const gate5 = probe.errors;
  const groups = [gate1, gate2, gate3, gate4, gate5];
  const gates: GateStatus[] = groups.map((g, i) => ({ gate: i + 1, name: GATE_NAMES[i]!, status: g.length ? 'FAIL' : 'PASS', errorCount: g.length }));
  const errors = groups.flat().map(clipFix);

  if (errors.length) {
    if (record) {
      await appendFeed({ kind: 'verifier', title: `finalize-and-verify FAILED: ${errors.length} error(s) in ${gates.filter((g) => g.status === 'FAIL').map((g) => g.name).join(', ')}`, status: 'error', draftId, detail: errors.slice(0, 6).map((x) => `${x.code} @ ${x.path}`).join('; '), ...feedVis });
      await saveLatestVerification({ at: Date.now(), status: 'FAILED', gates, errors: errors.slice(0, 50), probe: probe.summary, draftId });
    }
    return { status: 'FAILED', errorCount: errors.length, errors: errors.slice(0, MAX_RETURNED_ERRORS), gates, probe: probe.summary };
  }

  const cartridge = parsed.success ? (parsed.data as SimulationCartridge) : (candidate as SimulationCartridge);
  let cartridgeId = String(cartridge.id).replace(/[^A-Za-z0-9_.\-]/g, '_').slice(0, 64);
  const telemetry = draftId ? ((await store().get<ScrubTelemetry>(`telemetry:${draftId}`)) ?? null) : null;
  if (opts.persist !== false) {
    const origin = opts.origin ?? 'compiled';
    const index = (await store().get<CartridgeIndexEntry[]>('cartridges:index')) ?? [];
    // Never overwrite a bundled sample/template id or another account's build.
    const existing = index.find((x) => x.id === cartridgeId);
    const reserved = existing ? existing.origin !== 'compiled' || (existing.ownerAccountId && existing.ownerAccountId !== opts.ownerAccountId) : false;
    // The index is capped, so the stored value carries its owner too: an evicted build stays reserved.
    const prior = await store().get<Loose>(`cartridge:${cartridgeId}`);
    const priorTaken = !!prior && (prior.origin !== 'compiled' || prior.ownerAccountId !== opts.ownerAccountId);
    // Bundled templates are served before KVS (tpl-*), so a build that kept a template id gets a new one.
    if (origin === 'compiled' && (reserved || priorTaken || /^(?:sample-|tpl-|occ-\d\d-)/.test(cartridgeId))) cartridgeId = `${cartridgeId.slice(0, 50)}_${newId('b').slice(2)}`.slice(0, 80);
    // Visibility source comes from the server-side draft, never from the agent-written cartridge.
    const sourceKind = draftSourceKind;
    const sourceJiraProject = draftProject;
    const access = {
      ...(opts.ownerAccountId ? { ownerAccountId: opts.ownerAccountId } : {}),
      ...(sourceKind ? { sourceKind } : {}),
      ...(sourceJiraProject ? { sourceJiraProject } : {}),
    };
    // Access metadata travels with the value (getCartridge's Zod parse strips it). The project is
    // stored as sourceProjectKey so it never mixes with the cartridge's own sourceJiraProject field.
    await store().set(`cartridge:${cartridgeId}`, { ...cartridge, id: cartridgeId, origin, ownerAccountId: opts.ownerAccountId, sourceKind, sourceProjectKey: sourceJiraProject });
    const entry: CartridgeIndexEntry = {
      id: cartridgeId,
      title: cartridge.title,
      domainPack: cartridge.domainPack,
      skin: cartridge.osProfile.skin,
      roomGlbId: cartridge.world.roomGlbId,
      colorPalette: {
        primary: cartridge.world.colorPalette.primary,
        secondary: cartridge.world.colorPalette.secondary,
        accent: cartridge.world.colorPalette.accent,
      },
      gradingMode: cartridge.evaluatorConfig.gradingMode,
      sourceIssueKeys: cartridge.sourceIssueKeys.slice(0, 10),
      draftId,
      createdAt: Date.now(),
      origin,
      ...access,
    };
    // Re-read right before writing to shrink the window for concurrent builds.
    const fresh = (await store().get<CartridgeIndexEntry[]>('cartridges:index')) ?? index;
    const next = [entry, ...fresh.filter((x) => x.id !== cartridgeId)].slice(0, MAX_INDEX_ENTRIES);
    // Entries are ~0.5 KB typically but up to ~1.7 KB with non-ASCII titles/keys: drop the oldest until it fits.
    while (next.length > 1 && utf8Bytes(JSON.stringify(next)) > MAX_INDEX_BYTES) next.pop();
    await store().set('cartridges:index', next);
  }
  if (record) {
    await saveLatestVerification({ at: Date.now(), status: 'PASS', gates, errors: [], probe: probe.summary, draftId, cartridgeId });
    await appendFeed({ kind: 'verifier', title: `finalize-and-verify PASS: 5/5 gates · ${cartridge.title}`, status: 'ok', draftId, detail: `Cartridge ${cartridgeId} · ${cartridge.osProfile.skin} · probe ${probe.summary.connectivityMode}${probe.summary.model ? ` (${probe.summary.model})` : ''}`, ...feedVis });
  }
  return { status: 'PASS', cartridgeId, warnings, ...(opts.exportCartridge ? { cartridge: { ...cartridge, id: cartridgeId } } : {}), verificationSummary: { gates, probe: probe.summary }, telemetry };
}
