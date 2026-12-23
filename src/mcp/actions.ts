// The shared Forge actions exposed through rovo:mcp (external MCP harnesses) and rovo:agent
// (in-Jira Sim Architect). Every response is PII-aliased, contains no secret values and appends a
// live event to the execution feed.

import { evaluateAttempt } from '../runtime/aiEvaluator';
import { compileFromIR } from '../compiler/irCompiler';
import type { OsSkin } from '../types/cartridge';
import { CONTRACT_FILES } from './contracts.generated';
import { npcRespond } from '../runtime/npcBridge';
import { z } from 'zod';
import { InobCharacterSchema, OSProfileSchema, formatIssuePath, type VerifierError } from '../types/cartridge';
import { buildDemoWorkspace } from '../jira/demoSeeder';
import { harvestJira, parseIssueKeys, sanitizeProjectKey } from '../jira/harvester';
import { enrichWithTeamworkGraph } from '../jira/teamworkGraph';
import { postScorecardComment, type Scorecard } from '../jira/debriefPoster';
import { scrubContextDeterministically, type RawContextInput, type ScrubResult } from '../privacy/piiScrubber';
import { rescanForPii } from '../privacy/piiRescanner';
import { listSecretVarNames } from '../vault/secretVault';
import { UNKNOWN_ACCOUNT, accountIdFrom, ownedBy } from '../identity';
import { OS_EMITTED_EVENTS, validTriggerEvents, declaredVfsPaths, declaredEmailIds, declaredTicketKeys, declaredAlertIds } from '../shared/osContract';
import { MAX_CARTRIDGE_BYTES, enhance, finalizeAndVerify, secretRefErrors } from '../verifier/finalizeAndVerify';
import { verifyTaskDag } from '../verifier/dagVerifier';
import { validateNpcColors } from '../shared/colorPalette';
import { catalogSummary, GLB_CATALOG, generatedRegistry, isUsableGenerated } from '../catalog/glbCatalog';
import { DOMAIN_IDS, domainTemplate, fetchTier2Contracts, getTier1Menu } from './contractLoader';
import { generateRealistic3dAsset, refreshPendingAssets } from './assetGen3d';
import { appendFeed, type FeedVisibility } from './feed';
import { store } from '../storage/store';
import { compiledEntry, cartridgeAccess, getCartridge } from '../runtime/cartridgeRegistry';

export type ActionPayload = Record<string, unknown> & { context?: { cloudId?: string; [k: string]: unknown } };
const inputsOf = (p: ActionPayload | undefined): Record<string, unknown> => ((p?.inputs as Record<string, unknown>) ?? p ?? {}) as Record<string, unknown>;
const DRAFT_RE = /^[A-Za-z0-9_.\-]{3,80}$/;
const truthy = (v: unknown) => v === true || v === 'true' || v === 'yes' || v === 1;

export interface ExtractOptions {
  projectKey?: string;
  issueKeys?: string;
  useDemoWorkspace?: boolean;
  supplementalText?: string;
  cloudId?: string;
  ownerAccountId?: string;
}

/**
 * Accepts a JSON string or an already-parsed object (some MCP clients send objects). maxBytes is
 * UTF-8, which is what the KVS value limit counts; maxChars stays as the per-input budget.
 */
function parseJsonInput(v: unknown, maxChars = 120_000, maxBytes = MAX_CARTRIDGE_BYTES): { ok: true; value: unknown } | { ok: false; fix: string } {
  const isObject = v !== null && typeof v === 'object';
  const text = isObject ? JSON.stringify(v) : String(v ?? '');
  if (!isObject && !text.trim()) return { ok: false, fix: 'Input is empty.' };
  if (text.length > maxChars) return { ok: false, fix: `Input is ${text.length} characters; the limit is ${maxChars}.` };
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > maxBytes) return { ok: false, fix: `Input is ${(bytes / 1024).toFixed(1)} KB (UTF-8); the limit is ${(maxBytes / 1024).toFixed(1)} KB.` };
  if (isObject) return { ok: true, value: v };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    return { ok: false, fix: `Not valid JSON: ${String((e as Error).message).slice(0, 100)}` };
  }
}

const failed = (path: string, code: string, fix: string) => ({ status: 'FAILED', errorCount: 1, errors: [{ gate: 'SCHEMA', path, code, fix }] });

function draftVisibility(draft: Record<string, any> | null | undefined, owner?: string): FeedVisibility {
  const hasSop = Array.isArray(draft?.workflowIR?.supplementalNotes) && draft.workflowIR.supplementalNotes.length > 0;
  if (draft?.source === 'demo' && !hasSop) return {};
  const project = draft?.source === 'jira' && typeof draft?.workflowIR?.sourceProjectKey === 'string' ? String(draft.workflowIR.sourceProjectKey).slice(0, 40) : undefined;
  return {
    restricted: true,
    ...(owner ? { ownerAccountId: owner } : draft?.ownerAccountId ? { ownerAccountId: String(draft.ownerAccountId) } : {}),
    ...(project ? { sourceJiraProject: project } : {}),
  };
}

/**
 * The domain the agent picked (it may differ from the IR's suggestion). Saved on the draft so the
 * wire-inob anchor check and the in-Jira compiler use the same room, grading mode and score.
 */
async function recordDomainPack(draftId: string, draft: Record<string, any>, raw: unknown): Promise<{ ok: true; domainPack?: string } | { ok: false; error: ReturnType<typeof failed> }> {
  const current = typeof draft.partial?.domainPack === 'string' ? (draft.partial.domainPack as string) : undefined;
  const wanted = String(raw ?? '').trim().toLowerCase();
  if (!wanted || wanted === current) return { ok: true, domainPack: current };
  if (wanted !== 'custom' && !DOMAIN_IDS.includes(wanted)) return { ok: false, error: failed('domainPack', 'INVALID_DOMAIN_PACK', `Use one of: ${[...DOMAIN_IDS, 'custom'].join(', ')}.`) };
  draft.partial = { ...(draft.partial ?? {}), domainPack: wanted };
  await store().set(`draft:${draftId}`, draft);
  return { ok: true, domainPack: wanted };
}

/** Loads a draft created by extract-jira-context-brief and owned by the caller. Never creates one. */
async function requireDraft(caller: string | undefined, draftIdRaw: unknown): Promise<{ ok: true; draftId: string; draft: Record<string, any>; owner: string } | { ok: false; error: ReturnType<typeof failed> }> {
  const draftId = String(draftIdRaw ?? '').trim();
  if (!DRAFT_RE.test(draftId)) return { ok: false, error: failed('draftId', 'INVALID_DRAFT_ID', 'Use the draftId returned by extract-jira-context-brief.') };
  const draft = await store().get<Record<string, any>>(`draft:${draftId}`);
  if (!draft) return { ok: false, error: failed('draftId', 'DRAFT_NOT_FOUND', 'No such draft. Call extract-jira-context-brief first and use the draftId it returns.') };
  const owner = await accountIdFrom(caller);
  // Fail closed: without a known caller nobody can claim the draft.
  if (owner === UNKNOWN_ACCOUNT) return { ok: false, error: failed('draftId', 'CALLER_UNKNOWN', 'CareerForge could not identify your Atlassian account. Reconnect the MCP client with your Atlassian login and retry.') };
  if (!ownedBy(draft, owner)) return { ok: false, error: failed('draftId', 'DRAFT_NOT_YOURS', 'This draft belongs to another user. Run extract-jira-context-brief to create your own.') };
  return { ok: true, draftId, draft, owner };
}

/** Shared by the MCP action and the Studio UI. The raw excerpt is only ever returned to the UI owner. */
export async function extractContext(opts: ExtractOptions): Promise<ScrubResult & { scrubbedExcerpt: string; rawExcerptForOwner: string; teamworkGraph: { status: string; linkedItems: number; note?: string }; source: string }> {
  const issueKeys = parseIssueKeys(opts.issueKeys);
  const projectKey = sanitizeProjectKey(opts.projectKey) ?? undefined;
  const selected = String(opts.issueKeys ?? '').trim().split(/[\s,;]+/).filter(Boolean);
  if (selected.length !== issueKeys.length || (opts.projectKey && !projectKey) ||
      (issueKeys.length && issueKeys.some(k => k.split('-')[0] !== (projectKey ?? issueKeys[0]!.split('-')[0]))))
    throw new Error('Select up to 25 valid issues from one Jira project.');
  const useDemo = opts.useDemoWorkspace === true;
  if (useDemo && (projectKey || issueKeys.length)) throw new Error('Choose either Jira issues or the sample workspace.');
  if (!useDemo && !projectKey && !issueKeys.length) throw new Error('Choose a Jira project or issue keys. Use useDemoWorkspace=true only for sample practice.');
  let raw: RawContextInput;
  if (useDemo) raw = buildDemoWorkspace();
  else {
    raw = await harvestJira({ projectKey, issueKeys });
    const missing = issueKeys.filter(key => !raw.issues.some(issue => issue.key === key));
    if (missing.length) throw new Error('Selected Jira issues unavailable: ' + missing.join(', '));
    const graph = await enrichWithTeamworkGraph(opts.cloudId, raw.issues.map((i) => ({ id: i.id, key: i.key })));
    raw.teamworkGraph = { status: graph.status, relations: graph.relations, note: graph.note };
  }
  const sop = String(opts.supplementalText ?? '').slice(0, 20000);
  if (sop.trim()) raw.supplementalText = [raw.supplementalText, sop].filter(Boolean).join('\n\n');
  const result = await scrubContextDeterministically(raw);
  const owner = opts.ownerAccountId;
  await store().set(`draft:${result.draftId}`, { workflowIR: result.workflowIR, createdAt: Date.now(), source: raw.source, partial: {}, ...(owner ? { ownerAccountId: owner } : {}) });
  if (owner && !owner.startsWith(UNKNOWN_ACCOUNT)) await store().set(`draft:latest:${owner}`, result.draftId);
  const vis: FeedVisibility = raw.source === 'demo' && !sop.trim() ? {} : { restricted: true, ...(owner ? { ownerAccountId: owner } : {}), ...(raw.source === 'jira' ? { sourceJiraProject: raw.projectKey } : {}) };
  await appendFeed({
    kind: 'mcp_call',
    title: `extract-jira-context-brief: ${result.workflowIR.steps.length} issues · ${result.telemetry.entitiesAliased} entities aliased · ${result.telemetry.savingsPct}% tokens saved`,
    status: 'ok',
    tokens: result.telemetry.compiledIrTokens,
    draftId: result.draftId,
    detail: `${raw.source === 'demo' ? 'Sample Enterprise Workspace' : `Jira ${raw.projectKey}`} · Teamwork Graph: ${raw.teamworkGraph?.status ?? 'n/a'}`,
    ...vis,
  });
  return { ...result, source: raw.source, teamworkGraph: { status: raw.teamworkGraph?.status ?? 'not_requested', linkedItems: raw.teamworkGraph?.relations.length ?? 0, note: raw.teamworkGraph?.note } };
}

export async function extractJiraContextBrief(p: ActionPayload, caller?: string, cloudId?: string) {
  const i = inputsOf(p);
  const owner = await accountIdFrom(caller);
  if (owner === UNKNOWN_ACCOUNT) {
    return failed('draftId', 'CALLER_UNKNOWN', 'CareerForge could not identify your Atlassian account. Reconnect the MCP client with your Atlassian login and retry.');
  }
  const target = String(i.deliveryTarget ?? '').trim().toLowerCase();
  if (!['web', 'localhost', 'forge'].includes(target))
    return failed('deliveryTarget', 'TARGET_REQUIRED', 'Ask the user: Web app, localhost, or Forge in Jira? Wait for their choice. Never assume a destination.');
  if (i.resumeDraftId) {
    const d = await requireDraft(caller, i.resumeDraftId);
    if (!d.ok) return d.error;
    await store().set('draft:' + d.draftId + ':target', target);
    await appendFeed({ kind: 'mcp_call', title: 'Resumed scrubbed workflow · ' + target, draftId: d.draftId, restricted: true, ownerAccountId: owner, status: 'ok' });
    return { draftId: d.draftId, deliveryTarget: target, workflowIR: d.draft.workflowIR,
      nextStep: 'Use fetch-tier2-skill-contract with draftId, one domain and an OS. Keep existing SOP notes.' };
  }
  const res = await extractContext({
    projectKey: i.projectKey as string | undefined,
    issueKeys: i.issueKeys as string | undefined,
    useDemoWorkspace: truthy(i.useDemoWorkspace),
    supplementalText: typeof i.supplementalText === 'string' ? i.supplementalText : undefined,
    cloudId: cloudId ?? p?.context?.cloudId,
    ownerAccountId: owner,
  });
  await store().set(`draft:${res.draftId}:target`, target);
  // MCP response: compact IR only (no raw excerpt, no full scrubbed narrative) for token efficiency.
  return {
    deliveryTarget: target,
    draftId: res.draftId,
    workflowIR: res.workflowIR,
    telemetry: res.telemetry,
    aliasPreviewDiff: res.aliasPreviewDiff,
    teamworkGraph: res.teamworkGraph,
    resourceRequest: { draftId: res.draftId, moduleIds: res.workflowIR.suggestedDomain, tool: 'fetch-tier2-skill-contract' },
    nextStep: 'Pass draftId to fetch-tier2-skill-contract with one domain and the requested OS for the complete resource bundle. Call list-tier1-menu and list-secret-var-names, check the 4-item sufficiency list, then fetch-tier2-skill-contract with moduleIds like "intake-router,os-windows,inob-wiring,realistic-3d,<one occ-* id or custom>".',
  };
}

/** Literal, paged search over the shipped documentation only. No KVS, user data or filesystem paths. */
export function searchResources(p: ActionPayload) {
  const i = inputsOf(p);
  const query = String(i.query ?? '').trim().toLowerCase().slice(0, 120);
  const offset = Math.max(0, Math.floor(Number(i.offset) || 0));
  const files = Object.keys(CONTRACT_FILES);
  if (!query) return { files, usage: 'Search a literal keyword or file name. Use offset to page through results.' };
  const matches: Array<{ file: string; line: number; text: string }> = [];
  for (const file of files) {
    const fileMatch = file.toLowerCase().includes(query);
    CONTRACT_FILES[file]!.split('\n').forEach((line, n) => {
      const at = line.toLowerCase().indexOf(query);
      if (at >= 0 || fileMatch) {
        const start = Math.max(0, at - 100);
        matches.push({ file, line: n + 1, text: line.slice(start, start + 480) });
      }
    });
  }
  return { total: matches.length, matches: matches.slice(offset, offset + 20), nextOffset: offset + 20 < matches.length ? offset + 20 : null };
}

export async function listTier1Menu() {
  const menu = await getTier1Menu();
  await appendFeed({ kind: 'skill_loaded', title: `Tier 1 menu loaded (~${menu.estimatedTokens} tokens, 11 domain templates NOT loaded)`, status: 'ok', tokens: menu.estimatedTokens });
  return menu;
}

// Deliberately project metadata here. Do not spread stored records into MCP responses.
async function vaultTraits() {
  const { availableKeys, elements, rule } = await listSecretVarNames();
  return {
    availableKeys: availableKeys.map(({ varName, provider, configured, traits }) => ({ varName, provider, configured, traits })),
    elements, rule,
  };
}

export async function fetchTier2SkillContract(p: ActionPayload, caller?: string) {
  const input = inputsOf(p);
  const d = input.draftId === undefined ? undefined : await requireDraft(caller, input.draftId);
  if (d && !d.ok) return d.error;
  const ids = new Set(String(input.moduleIds ?? '').toLowerCase().split(/[\s,;]+/).filter(Boolean));
  const packs = [...ids].filter(id => DOMAIN_IDS.includes(id) || id === 'custom');
  if (d && packs.length !== 1) return failed('moduleIds', 'CHOOSE_DOMAIN', 'Include exactly one occ-* domain or custom with your draftId.');
  const pack = packs[0]!;
  if (d) {
    for (const id of ['intake-router', 'inob-wiring', 'realistic-3d']) ids.add(id);
    if (![...ids].some(id => id.startsWith('os-'))) ids.add('os-' + (domainTemplate(pack)?.osProfile.skin ?? 'windows'));
    if (ids.size > 8) return failed('moduleIds', 'TOO_MANY_MODULES', 'Select one domain and one OS.');
  }
  const res = await fetchTier2Contracts([...ids].join(','));
  const scope = d ? { draftId: d.draftId, restricted: true, ownerAccountId: d.owner } : {};
  for (const m of res.loaded) await appendFeed({ ...scope, kind: 'skill_loaded', title: 'Tier 2 module loaded: ' + m.id, status: 'ok', tokens: m.tokens });
  if (res.errors.length) {
    await appendFeed({ ...scope, kind: 'skill_loaded', title: 'Unknown module. Check list-tier1-menu.', status: 'warn' });
    return res;
  }
  if (!d) return res;
  const vault = await vaultTraits();
  const domain = await recordDomainPack(d.draftId, d.draft, pack);
  if (!domain.ok) return domain.error;
  const modules = res.loaded.map(m => m.id);
  const skin = modules.find(id => /^os-(windows|macos|ubuntu)$/.test(id))?.slice(3) as OsSkin | undefined;
  if (!d.draft.workflowIR.steps.some((step: {type?: string}) => !/epic/i.test(step.type ?? '')))
    return failed('draftId', 'NO_WORK', 'Select at least one non-Epic issue.');
  const compiled = compileFromIR(d.draft.workflowIR, { domainPack: pack, skin });
  const inventory = {
    tasks: compiled.tasks.map(t => ({ id: t.id, title: t.title, issue: t.sourceIssueKey, weight: t.weight, dependsOn: t.dependsOn, predicate: t.completionPredicate })),
    files: compiled.osProfile.vfsFiles.map(f => f.path), mail: compiled.osProfile.seedEmails.map(e => e.id),
    colleagues: compiled.inobCharacters.map(n => ({ id: n.id, alias: n.aliasName })), skin: compiled.osProfile.skin,
  };
  await store().set('draft:' + d.draftId + ':resources', { pack, modules, skin: compiled.osProfile.skin, at: Date.now() });
  await appendFeed({ ...scope, kind: 'mcp_call', title: 'Resources ready · ' + pack + ' · Vault traits loaded', status: 'ok',
    detail: 'Next: tailor the workflow, desktop, colleagues and palette. Submit patchJson to finalize-and-verify.', tokens: res.totalTokens });
  return { ...res, draftId: d.draftId, vault, inventory, next: 'Enhance the starter with patchJson and finalize-and-verify. Use only configured variable names for live services.' };
}

export async function listSecretNames() {
  const res = await vaultTraits();
  await appendFeed({ kind: 'mcp_call', title: 'Catalog & Vault · capability traits loaded', status: 'ok' });
  return res;
}

export async function exportCartridge(p: ActionPayload, caller?: string) {
  const owner = await accountIdFrom(caller);
  const id = String(inputsOf(p).cartridgeId ?? '');
  const denied = failed('cartridgeId', 'EXPORT_UNAVAILABLE', 'Use the cartridgeId of your own verified build.');
  if (owner === UNKNOWN_ACCOUNT || !/^[A-Za-z0-9_.-]{1,80}$/.test(id)) return denied;
  const access = await cartridgeAccess(id);
  if (access?.origin !== 'compiled' || access.ownerAccountId !== owner) return denied;
  const cartridge = await getCartridge(id);
  if (!cartridge) return denied;
  await appendFeed({ kind: 'mcp_call', title: 'Verified cartridge exported', restricted: true, ownerAccountId: owner, status: 'ok' });
  return { cartridge, player: 'https://github.com/vibecoder0715/careerforge#agent-workflow--local-player' };
}

/** An authenticated owner can play a saved colleague locally via the live AI brain. Never accept provider credentials or a persona from the client. */
export async function playColleague(p: ActionPayload, caller?: string) {
  const i = inputsOf(p);
  const id = String(i.cartridgeId ?? '');
  const owner = await accountIdFrom(caller);
  const entry = owner !== UNKNOWN_ACCOUNT ? await compiledEntry(id) : undefined;
  const cartridge = entry?.ownerAccountId === owner ? await getCartridge(id) : null;
  const npcId = String(i.npcId ?? '');
  if (!cartridge || !cartridge.inobCharacters.some(n => n.id === npcId))
    return failed('cartridgeId', 'PLAY_UNAVAILABLE', 'Choose a colleague from your own verified build.');
  let ctx: {
    history?: Array<{ user: string; assistant: string }>;
    firedEvents?: string[];
    currentMood?: 'neutral' | 'supportive' | 'urgent' | 'skeptical';
    sceneFacts?: string[];
    progressFacts?: string[];
    turnIndex?: number;
  } = {};
  if (i.contextJson !== undefined && String(i.contextJson).trim() !== '') {
    const parsed = parseJsonInput(i.contextJson, 40_000);
    const valid = z
      .object({
        history: z.array(z.object({ user: z.string(), assistant: z.string() })).max(12).optional(),
        firedEvents: z.array(z.string()).max(20).optional(),
        currentMood: z.enum(['neutral', 'supportive', 'urgent', 'skeptical']).optional(),
        sceneFacts: z.array(z.string()).max(10).optional(),
        progressFacts: z.array(z.string()).max(10).optional(),
        turnIndex: z.number().int().min(0).optional(),
      })
      .safeParse(parsed.ok ? parsed.value : null);
    if (!valid.success) return failed('contextJson', 'INVALID_CONTEXT', 'contextJson must be a valid turn context JSON object.');
    ctx = valid.data;
  }
  try {
    const turn = await npcRespond({
      cartridge,
      npcId,
      userText: String(i.userText ?? '').slice(0, 1200),
      history: ctx.history,
      firedEvents: ctx.firedEvents,
      currentMood: ctx.currentMood,
      sceneFacts: ctx.sceneFacts,
      progressFacts: ctx.progressFacts,
      turnIndex: ctx.turnIndex,
      draftId: entry?.draftId,
    });
    const { spokenText, display, action, mood, source, model, keyVar, failedOver } = turn;
    return { npcId, spokenText, display, action, mood, source, model, keyVar, failedOver };
  } catch (e) {
    return failed('userText', 'LIVE_AI_UNAVAILABLE', e instanceof Error ? e.message : 'Live colleague AI unavailable.');
  }
}

/** Imported attempts are untrusted practice. They never create a publishable Jira attempt. */
export async function gradePractice(p: ActionPayload, caller?: string) {
  const i = inputsOf(p);
  const owner = await accountIdFrom(caller);
  const id = String(i.cartridgeId ?? '');
  const entry = owner !== UNKNOWN_ACCOUNT ? await compiledEntry(id) : undefined;
  const cartridge = entry?.ownerAccountId === owner ? await getCartridge(id) : null;
  if (!cartridge) return failed('cartridgeId', 'PLAY_UNAVAILABLE', 'Use your own verified build.');
  const input = parseJsonInput(i.evidenceJson, 180000);
  const value = z.union([z.string(), z.number(), z.boolean(), z.null()]);
  const evidence = z.object({
    stateMap: z.record(z.string(), value),
    eventLog: z.array(z.object({ ts: z.number(), event: z.string(), stateKey: z.string().optional(), value: value.optional(), detail: z.record(z.string(), z.unknown()).optional() })).max(500),
    transcript: z.string().optional(),
    dialogue: z.array(z.object({ speaker: z.enum(['trainee', 'npc']), npcId: z.string(), text: z.string() })).max(500),
    mailSent: z.array(z.object({ to: z.string().optional(), subject: z.string().optional(), body: z.string(), inReplyTo: z.string().optional(), ts: z.number().optional() })).max(30).optional(),
    ticketComments: z.array(z.object({ key: z.string(), status: z.string().optional(), author: z.string().optional(), text: z.string(), ts: z.number().optional() })).max(50).optional(),
    durationSec: z.number().min(0).optional(),
  }).safeParse(input.ok ? input.value : null);
  if (!evidence.success) return failed('evidenceJson', 'INVALID_EVIDENCE', 'Use the practice player evidence payload, up to 180000 characters and 500 events.');
  try {
    return await evaluateAttempt({ ...evidence.data, cartridge, draftId: entry?.draftId, practiceOnly: true });
  } catch (e) {
    return failed('evidenceJson', 'LIVE_AI_UNAVAILABLE', e instanceof Error ? e.message : 'Live AI evaluator unavailable.');
  }
}

export async function listRealisticGlbCatalog(p: ActionPayload) {
  const registry = await refreshPendingAssets().catch(() => generatedRegistry());
  const res = catalogSummary(String(inputsOf(p).category ?? 'all'), await registry);
  await appendFeed({ kind: 'mcp_call', title: `list-realistic-glb-catalog (${String(inputsOf(p).category ?? 'all')})`, status: 'ok' });
  return res;
}

export async function generateRealistic3d(p: ActionPayload) {
  const i = inputsOf(p);
  const default3d = i.secretRef ? undefined : (await vaultTraits()).elements.find(e => e.element === 'asset_3d')?.configured[0];
  const res = await generateRealistic3dAsset({ prompt: String(i.prompt ?? ''), secretRef: String(i.secretRef ?? default3d ?? ''), category: String(i.category ?? 'prop') });
  await appendFeed({ kind: 'mcp_call', title: `generate-realistic-3d-asset: ${res.status}`, status: res.status === 'READY' || res.status === 'PENDING' ? 'ok' : 'warn' });
  return res;
}

function zodErrors(error: z.ZodError, prefix: string): VerifierError[] {
  return error.issues.map((issue) => ({ gate: 'SCHEMA', path: `${prefix}${issue.path.length ? (typeof issue.path[0] === 'number' ? '' : '.') + formatIssuePath(issue.path) : ''}`, code: `ZOD_${String(issue.code).toUpperCase()}`, fix: issue.message }));
}

export async function configureOsProfile(p: ActionPayload, caller?: string) {
  const i = inputsOf(p);
  const d = await requireDraft(caller, i.draftId);
  if (!d.ok) return d.error;
  const { draftId } = d;
  const input = parseJsonInput(i.osConfigJson, 80_000);
  if (!input.ok) return failed('osConfigJson', 'INVALID_JSON', `osConfigJson must be a JSON OSProfile object. ${input.fix}`);
  const previous = await store().get(`draft:${draftId}:os`);
  const json = previous ? enhance(previous, input.value) : input.value;
  const parsed = OSProfileSchema.safeParse(json);
  const errors: VerifierError[] = parsed.success ? [] : zodErrors(parsed.error, 'osProfile');
  // OS-level DAG checks (alert emitters and duplicate OS entries), batched.
  const dag = verifyTaskDag({ osProfile: json, tasks: [{ id: 'probe', triggerEvent: 'sim:started', completionPredicate: { stateKey: 'mail:sent_count' }, successNextState: 'debrief_pass', weight: 100 }] }).filter(
    (e) => e.path.startsWith('osProfile.') && e.code !== 'APP_NOT_ENABLED' && e.code !== 'PRESENTER_DISABLED',
  );
  errors.push(...dag);
  errors.push(...(await rescanForPii(JSON.stringify(json), draftId)).map((l) => ({ gate: 'PII_RESCAN' as const, path: `osProfile.${l.path}`, code: 'PII_LEAK', fix: `Replace the raw ${l.type} (${l.maskedPreview}) with its typed alias.` })));
  const vis = draftVisibility(d.draft, d.owner);
  if (errors.length) {
    await appendFeed({ kind: 'mcp_call', title: `configure-os-profile FAILED (${errors.length} errors)`, status: 'error', draftId, ...vis });
    return { status: 'FAILED', errorCount: errors.length, errors };
  }
  const os = parsed.data!;
  await store().set(`draft:${draftId}:os`, os);
  await appendFeed({ kind: 'mcp_call', title: `configure-os-profile: ${os.skin} · ${os.enabledApps.length} apps · ${os.vfsFiles.length} VFS files staged`, status: 'ok', draftId, ...vis });
  // Hand back exactly what tasks may reference, so Gate 4 passes on the first finalize.
  const view = { osProfile: os };
  return {
    status: 'STAGED',
    draftId,
    skin: os.skin,
    enabledApps: os.enabledApps,
    taskContract: {
      triggerEvents: validTriggerEvents(view),
      stateKeys: [
        'mail:sent_count',
        'presenter:completed',
        'terminal:last_exit_code',
        ...declaredVfsPaths(view).map((x) => `vfs:${x}`),
        ...declaredEmailIds(view).map((x) => `mail:replied:${x}`),
        ...declaredTicketKeys(view).map((x) => `mini_jira:${x}.status`),
        ...declaredAlertIds(view).map((x) => `phone:${x}.acked`),
        'inob:<npcId>.mood',
      ],
    },
    next: 'Wire colleagues as needed. Finalize with domainPack and patchJson to enhance the template and Jira work. Omit cartridgeJson unless replacing the whole build.',
  };
}

export async function wireInobCharacters(p: ActionPayload, caller?: string) {
  const i = inputsOf(p);
  const d = await requireDraft(caller, i.draftId);
  if (!d.ok) return d.error;
  const { draftId } = d;
  const domain = await recordDomainPack(draftId, d.draft, i.domainPack);
  if (!domain.ok) return domain.error;
  const input = parseJsonInput(i.charactersJson, 40_000);
  if (!input.ok) return failed('charactersJson', 'INVALID_JSON', `charactersJson must be a JSON array of InobCharacter objects. ${input.fix}`);
  const previous = await store().get(`draft:${draftId}:inob`);
  const json = previous ? enhance(previous, input.value, 'inobCharacters') : input.value;
  if (!Array.isArray(json) || json.length === 0 || json.length > 6) return failed('charactersJson', 'INVALID_CHARACTER_COUNT', 'Send an array of 1-6 InobCharacter objects.');
  const parsed = z.array(InobCharacterSchema).min(1).max(6).safeParse(json);
  const errors: VerifierError[] = parsed.success ? [] : zodErrors(parsed.error, 'inobCharacters');
  const list = (json as unknown[]).map((n) => (n && typeof n === 'object' ? (n as Record<string, unknown>) : {}));
  const generated = new Set((await generatedRegistry()).filter((g) => isUsableGenerated(g) && g.category === 'character').map((g) => g.glbModelId));
  // Same secret rule as Gate 2 (AI keys: gemini/openai, voice keys: elevenlabs, fallback lists too).
  errors.push(...(await secretRefErrors(list)));
  const zodMissingPaths = new Set(errors.filter((e) => e.gate === 'SCHEMA').map((e) => e.path));
  for (const v of validateNpcColors(list)) {
    if (v.code === 'MISSING_NPC_COLOR' && zodMissingPaths.has(v.path)) continue;
    errors.push({ gate: 'ASSET_INTEGRITY', ...v });
  }
  // Same rule as Gate 4: character triggers listen to OS events only.
  const events = new Set<string>(OS_EMITTED_EVENTS);
  // The room the in-Jira compiler would use for this draft, so anchors can be checked now.
  const ir = d.draft.workflowIR as { suggestedDomain?: string } | undefined;
  const room = domainTemplate(String(domain.domainPack ?? ir?.suggestedDomain ?? ''))?.world.roomGlbId ?? 'product_studio_v1';
  const anchors = Object.keys(GLB_CATALOG.rooms[room]?.anchors ?? {});
  const anchorWarnings: string[] = [];
  for (const [idx, n] of list.entries()) {
    const model = String(n.glbModelId ?? '');
    if (!GLB_CATALOG.characters[model] && !generated.has(model)) errors.push({ gate: 'ASSET_INTEGRITY', path: `inobCharacters[${idx}].glbModelId`, code: 'INVALID_CHARACTER_MODEL', fix: `Valid: ${Object.keys(GLB_CATALOG.characters).join(', ')}.` });
    const promptLen = String(n.systemPrompt ?? '').trim().length;
    if (promptLen < 80) errors.push({ gate: 'BRAIN_3D_PROBE', path: `inobCharacters[${idx}].systemPrompt`, code: 'PERSONA_TOO_SHALLOW', fix: 'Write at least 80 characters covering role, personality traits, speech style, and boundaries.' });
    if (promptLen > 2400) errors.push({ gate: 'BRAIN_3D_PROBE', path: `inobCharacters[${idx}].systemPrompt`, code: 'PROMPT_CAP_EXCEEDED', fix: 'Trim to 2400 characters.' });
    // Not an error: the agent may send its own world in cartridgeJson. It is told the default room's anchors.
    if (anchors.length && !anchors.includes(String(n.anchorId ?? ''))) anchorWarnings.push(`inobCharacters[${idx}].anchorId '${String(n.anchorId ?? '').slice(0, 40)}' is not in ${room}; valid: ${anchors.join(', ')}.`);
    (Array.isArray(n.stateTriggers) ? n.stateTriggers : []).forEach((t: unknown, k: number) => {
      const ev = String((t as { onEvent?: unknown })?.onEvent ?? '');
      if (!events.has(ev)) errors.push({ gate: 'DAG_VERIFIER', path: `inobCharacters[${idx}].stateTriggers[${k}].onEvent`, code: 'UNKNOWN_EMITTER', fix: `'${ev.slice(0, 60)}' has no emitter. Use one of: ${[...events].slice(0, 14).join(', ')}.` });
    });
  }
  errors.push(...(await rescanForPii(JSON.stringify(json), draftId)).map((l) => ({ gate: 'PII_RESCAN' as const, path: `inobCharacters${l.path.startsWith('[') ? '' : '.'}${l.path}`, code: 'PII_LEAK', fix: `Replace the raw ${l.type} (${l.maskedPreview}) with its typed alias.` })));
  const vis = draftVisibility(d.draft, d.owner);
  if (errors.length) {
    await appendFeed({ kind: 'mcp_call', title: `wire-inob-characters FAILED (${errors.length} errors)`, status: 'error', draftId, ...vis });
    return { status: 'FAILED', errorCount: errors.length, errors };
  }
  await store().set(`draft:${draftId}:inob`, parsed.data);
  await appendFeed({ kind: 'mcp_call', title: `wire-inob-characters: ${parsed.data!.length} INOB character(s) bound to GLB rigs`, status: 'ok', draftId, ...vis });
  return {
    status: 'STAGED',
    draftId,
    characters: parsed.data!.map((c) => ({ id: c.id, glbModelId: c.glbModelId, anchorId: c.anchorId, secretRef: c.secretRef })),
    defaultRoom: { roomGlbId: room, anchors },
    ...(anchorWarnings.length ? { warnings: anchorWarnings } : {}),
  };
}

export async function finalizeAndVerifyAction(p: ActionPayload, caller?: string) {
  const i = inputsOf(p);
  const d = await requireDraft(caller, i.draftId);
  if (!d.ok) return d.error;
  const domain = await recordDomainPack(d.draftId, d.draft, i.domainPack);
  if (!domain.ok) return domain.error;
  const target = await store().get<string>(`draft:${d.draftId}:target`);
  if (!target) return failed('deliveryTarget', 'TARGET_REQUIRED', 'Ask for web, localhost or forge and re-extract with deliveryTarget.');
  const resources = await store().get<{ pack: string }>('draft:' + d.draftId + ':resources');
  if (!resources || resources.pack !== domain.domainPack) {
    const fix = 'Call fetch-tier2-skill-contract with this draftId and moduleIds containing the chosen domain and OS. Then retry.';
    await appendFeed({ kind: 'mcp_call', status: 'error', title: 'Build paused · load draft resources', detail: fix, draftId: d.draftId, restricted: true, ownerAccountId: d.owner });
    return failed('domainPack', 'RESOURCES_REQUIRED', fix);
  }
  let patch: unknown;
  if (i.patchJson) {
    const parsed = parseJsonInput(i.patchJson);
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value))
      return failed('patchJson', 'INVALID_PATCH', 'Supply a partial cartridge JSON object.');
    patch = parsed.value;
  }
  const res = await finalizeAndVerify({ draftId: d.draftId, cartridgeJson: i.cartridgeJson, patch }, { expectedDomain: resources.pack, exportCartridge: target !== 'forge' || truthy(i.exportCartridge), liveProbe: true, persist: true, origin: 'compiled', ownerAccountId: d.owner });
  if (res.status === 'PASS') {
    return {
      ...res,
      deliveryTarget: target,
      ...(target !== 'forge' ? { player: {
        repository: 'https://github.com/vibecoder0715/careerforge',
        setup: 'npm ci && npm --prefix static/app-ui ci',
        run: target === 'localhost' ? 'npm --prefix static/app-ui run dev -- --host 127.0.0.1' : 'npm run build:ui',
        open: 'Simulations → Open verified cartridge JSON. Keep project exports private. Use static/app-ui/dist for web hosting.',
      } } : {}),
      report: target !== 'forge' ? 'Build and test the playable app from cartridge using the CareerForge player. Deliver the requested web build or running localhost URL. Protect project data. PASS verifies content only.' : 'Reply to the user in 4-6 plain sentences: done status, role and OS skin, the Gherkin tasks, token savings %, and the next step: open CareerForge Studio in the Jira project sidebar, go to Simulations and press Play.',
    };
  }
  return res;
}

export async function publishJiraDebrief(p: ActionPayload, caller?: string) {
  const i = inputsOf(p);
  const attemptId = String(i.attemptId ?? '');
  const issueKey = String(i.issueKey ?? '').trim().toUpperCase();
  if (!/^attempt_[A-Za-z0-9]{4,40}$/.test(attemptId)) return { status: 'FAILED', error: 'Unknown attemptId format.' };
  const card = await store().get<Scorecard>(`attempt:${attemptId}`);
  if (!card) return { status: 'FAILED', error: 'Attempt not found. The trainee must finish a simulation first.' };
  const callerId = await accountIdFrom(caller);
  if (!ownedBy(card, callerId)) return { status: 'FAILED', error: 'Only the trainee who played this attempt can publish it.' };
  const posted = await postScorecardComment(issueKey, card, (await compiledEntry(card.cartridgeId))?.draftId || undefined);
  await appendFeed({ kind: 'mcp_call', title: `publish-jira-debrief: scorecard posted to ${issueKey} (${card.overallScore}/100)`, status: 'ok', restricted: true, ownerAccountId: callerId, sourceJiraProject: issueKey.split('-')[0] });
  return { status: 'POSTED', ...posted, overallScore: card.overallScore, verdict: card.verdict };
}
