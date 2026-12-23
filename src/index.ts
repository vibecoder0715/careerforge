import Resolver from '@forge/resolver';
import api, { getAppContext, route } from '@forge/api';
import {
  configureOsProfile,
  extractContext,
  extractJiraContextBrief,
  fetchTier2SkillContract,
  exportCartridge, searchResources, playColleague, gradePractice,
  finalizeAndVerifyAction,
  generateRealistic3d,
  listRealisticGlbCatalog,
  listSecretNames,
  listTier1Menu,
  publishJiraDebrief,
  wireInobCharacters,
  type ActionPayload,
} from './mcp/actions';
import { appendFeed, listFeed, publicFeedEvent, type FeedVisibility } from './mcp/feed';
import { DOMAIN_INDEX, getTier1Menu } from './mcp/contractLoader';
import { fetchGeneratedAssetChunk, refreshPendingAssets } from './mcp/assetGen3d';
import { catalogSummary } from './catalog/glbCatalog';
import { deleteVaultSecret, listSecretVarNames, saveVaultSecret, setVaultModel } from './vault/secretVault';
import { cartridgeAccess, compiledEntry, getCartridge, listCartridges, type CartridgeAccess } from './runtime/cartridgeRegistry';
import { UNKNOWN_ACCOUNT, callerFromContext, cloudIdFromContext, ownedBy } from './identity';
import { npcRespond, ttsSynthesize } from './runtime/npcBridge';
import { evaluateAttempt } from './runtime/aiEvaluator';
import { compileFromIR } from './compiler/irCompiler';
import { finalizeAndVerify, type CartridgeIndexEntry } from './verifier/finalizeAndVerify';
import { listIssues, listProjects } from './jira/harvester';
import { postScorecardComment, type Scorecard } from './jira/debriefPoster';
import { redactSecrets } from './shared/secretPatterns';
import { newId, store } from './storage/store';
import type { WorkflowIR } from './privacy/piiScrubber';
import type { OsSkin, SimulationCartridge } from './types/cartridge';

// ── Forge action handlers (rovo:mcp tools + rovo:agent actions) ─────────────────────────────────
// Forge calls actions as (payload, context). The caller's accountId comes only from the platform
// context (context.principal.accountId), never from the LLM-supplied payload.
function guard<T>(name: string, fn: (p: ActionPayload, caller: string | undefined, cloudId: string | undefined) => Promise<T>) {
  return async (payload: ActionPayload, context?: unknown) => {
    const caller = callerFromContext(context);
    const cloudId = cloudIdFromContext(context);
    try {
      return await fn(payload ?? {}, caller, cloudId);
    } catch (e) {
      const message = redactSecrets(String((e as Error)?.message ?? e)).slice(0, 400);
      await appendFeed({ kind: 'mcp_call', title: `${name} error`, status: 'error', detail: message, restricted: true, ...(caller ? { ownerAccountId: caller } : {}) });
      return { status: 'ERROR', tool: name, message };
    }
  };
}

export const extractContextHandler = guard('extract-jira-context-brief', extractJiraContextBrief);
export const listTier1Handler = guard('list-tier1-menu', () => listTier1Menu());
export const fetchTier2Handler = guard('fetch-tier2-skill-contract', fetchTier2SkillContract);
export const listSecretsHandler = guard('list-secret-var-names', () => listSecretNames());
export const listGlbHandler = guard('list-realistic-glb-catalog', listRealisticGlbCatalog);
export const gen3dHandler = guard('generate-realistic-3d-asset', generateRealistic3d);
export const configOsHandler = guard('configure-os-profile', configureOsProfile);
export const wireInobHandler = guard('wire-inob-characters', wireInobCharacters);
export const searchResourcesHandler = guard('search-resources', async p => searchResources(p));
export const gradePracticeHandler = guard('grade-practice', gradePractice);
export const playColleagueHandler = guard('play-colleague', playColleague);
export const exportCartridgeHandler = guard('export-cartridge', exportCartridge);
export const finalizeVerifyHandler = guard('finalize-and-verify', finalizeAndVerifyAction);
export const publishDebriefHandler = guard('publish-jira-debrief', publishJiraDebrief);

// ── Custom UI resolver (CareerForge Studio + issue panel) ──────────────────────────────────────
const resolver = new Resolver();
type Req = { payload: Record<string, any>; context: Record<string, any> };
type Handler = (req: Req) => Promise<unknown>;

function define(name: string, fn: Handler) {
  resolver.define(name, async (req: unknown) => {
    try {
      return { ok: true, data: await fn(req as Req) };
    } catch (e) {
      return { ok: false, error: redactSecrets(String((e as Error)?.message ?? e)).slice(0, 400) };
    }
  });
}

async function requireJiraAdmin(): Promise<void> {
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, { headers: { Accept: 'application/json' } });
  const body = (await res.json().catch(() => ({}))) as { permissions?: { ADMINISTER?: { havePermission?: boolean } } };
  if (!res.ok || !body.permissions?.ADMINISTER?.havePermission) throw new Error('Only Jira administrators can change Vault secrets.');
}

function mcpEndpoint(): { appId: string | null; url: string } {
  try {
    const appId = getAppContext().appAri.appId;
    return { appId, url: `https://mcp.atlassian.com/forge/${appId}` };
  } catch {
    return { appId: null, url: 'https://mcp.atlassian.com/forge/<app-uuid>' };
  }
}

const SKINS: OsSkin[] = ['windows', 'macos', 'ubuntu'];

const accountOf = (context: Record<string, any> | undefined) => (typeof context?.accountId === 'string' && context.accountId ? (context.accountId as string) : UNKNOWN_ACCOUNT);
const ATTEMPT_RE = /^attempt_[A-Za-z0-9]{4,40}$/;
interface PlaySession { sessionId: string; cartridgeId: string; startedAt: number }
const PLAY_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const DRAFT_ID_RE = /^[A-Za-z0-9_.\-]{3,80}$/;

// ── Cartridge visibility: compiled builds follow the Jira permissions of their source project ──
type ProjectAccessCache = Map<string, Promise<boolean>>;

async function canBrowseProject(key: string): Promise<boolean> {
  try {
    const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?projectKey=${key}&permissions=BROWSE_PROJECTS`, { headers: { Accept: 'application/json' } });
    if (!res.ok) return false;
    const body = (await res.json()) as { permissions?: { BROWSE_PROJECTS?: { havePermission?: boolean } } };
    return body.permissions?.BROWSE_PROJECTS?.havePermission === true;
  } catch {
    return false;
  }
}

/**
 * Bundled samples/templates and Sample Enterprise Workspace builds are visible to everyone; the
 * owner always sees a build; a Jira build needs Browse Projects on its source project. A build with
 * no recorded project (legacy) is owner-only. The cache lives for one resolver invocation.
 */
async function canSee(entry: CartridgeAccess, caller: string, cache: ProjectAccessCache = new Map()): Promise<boolean> {
  if (entry.origin !== 'compiled') return true;
  if (caller !== UNKNOWN_ACCOUNT && entry.ownerAccountId === caller) return true;
  if (entry.sourceKind === 'demo') return true;
  const key = entry.sourceJiraProject;
  if (!key) return false;
  let allowed = cache.get(key);
  if (!allowed) cache.set(key, (allowed = canBrowseProject(key)));
  return allowed;
}

async function visibleCartridges(context: Record<string, any> | undefined, cache: ProjectAccessCache = new Map()): Promise<CartridgeIndexEntry[]> {
  const caller = accountOf(context);
  const all = await listCartridges();
  const keep = await Promise.all(all.map((e) => canSee(e, caller, cache)));
  return all.filter((_, i) => keep[i]);
}

/** Loads a cartridge the caller may see. A hidden one fails exactly like a missing id. */
async function loadCartridgeFor(id: unknown, context: Record<string, any> | undefined): Promise<SimulationCartridge> {
  const safe = String(id ?? '');
  const access = await cartridgeAccess(safe);
  if (!access || !(await canSee(access, accountOf(context)))) throw new Error('Cartridge not found.');
  const c = await getCartridge(safe);
  if (!c) throw new Error('Cartridge not found.');
  return c;
}

async function canSeeFeedItem(item: FeedVisibility | null | undefined, caller: string, cache: ProjectAccessCache): Promise<boolean> {
  if (!item?.restricted) return true;
  if (caller !== UNKNOWN_ACCOUNT && item.ownerAccountId === caller) return true;
  if (!item.sourceJiraProject) return false;
  let allowed = cache.get(item.sourceJiraProject);
  if (!allowed) cache.set(item.sourceJiraProject, (allowed = canBrowseProject(item.sourceJiraProject)));
  return allowed;
}

async function visibleFeed(context: Record<string, any> | undefined, limit = 200, cache: ProjectAccessCache = new Map()) {
  const caller = accountOf(context);
  const all = await listFeed();
  const keep = await Promise.all(all.map((e) => canSeeFeedItem(e, caller, cache)));
  return all.filter((_, i) => keep[i]).slice(0, limit).map(publicFeedEvent);
}

async function visibleLatestVerification(context: Record<string, any> | undefined, cache: ProjectAccessCache = new Map()): Promise<Record<string, unknown> | null> {
  const caller = accountOf(context);
  const mine = caller !== UNKNOWN_ACCOUNT ? await store().get<Record<string, unknown> & FeedVisibility>(`verify:latest:${caller}`) : undefined;
  const candidate = mine ?? (await store().get<Record<string, unknown> & FeedVisibility>('verify:latest'));
  if (!candidate || !(await canSeeFeedItem(candidate, caller, cache))) return null;
  const { restricted: _r, ownerAccountId: _o, sourceJiraProject: _p, ...pub } = candidate;
  return pub;
}

function cartridgeVisibility(access: CartridgeAccess | undefined, owner: string): FeedVisibility {
  if (!access || access.origin !== 'compiled' || access.sourceKind === 'demo') return {};
  return { restricted: true, ownerAccountId: owner, ...(access.sourceJiraProject ? { sourceJiraProject: access.sourceJiraProject } : {}) };
}

define('getWorkspaceState', async ({ context }) => {
  const cache: ProjectAccessCache = new Map();
  const [vault, cartridges, feed, latestVerification] = await Promise.all([listSecretVarNames(), visibleCartridges(context, cache), visibleFeed(context, 40, cache), visibleLatestVerification(context, cache)]);
  const latestDraft = await store().get<string>(`draft:latest:${accountOf(context)}`);
  const issueKey = context?.extension?.issue?.key ?? null;
  return {
    module: context?.extension?.type ?? context?.moduleKey ?? 'jira:projectPage',
    issueKey,
    projectKey: context?.extension?.project?.key ?? null,
    mcp: mcpEndpoint(),
    vault,
    cartridges,
    feed,
    latestVerification,
    latestDraftId: latestDraft ?? null,
    domains: DOMAIN_INDEX,
  };
});

const textOrUndefined = (v: unknown, max = 40_000) => (typeof v === 'string' ? v.slice(0, max) : undefined);

define('runScrubPreview', async ({ payload, context }) =>
  extractContext({
    projectKey: typeof payload?.projectKey === 'string' ? payload.projectKey : undefined,
    issueKeys: typeof payload?.issueKeys === 'string' ? payload.issueKeys : undefined,
    useDemoWorkspace: payload?.useDemoWorkspace === true,
    supplementalText: textOrUndefined(payload?.supplementalText),
    cloudId: context?.cloudId,
    ownerAccountId: accountOf(context),
  }),
);

define('listProjects', async () => listProjects());
define('listIssues', async ({ payload }) => listIssues(String(payload?.projectKey ?? '')));

define('quickCompile', async ({ payload, context }) => {
  const draftId = String(payload?.draftId ?? '');
  if (!DRAFT_ID_RE.test(draftId)) throw new Error('Run the PII scrub first so the compiler has a Workflow IR.');
  const owner = accountOf(context);
  const draft = await store().get<{ workflowIR: WorkflowIR; ownerAccountId?: string; source?: string }>(`draft:${draftId}`);
  if (!draft?.workflowIR) throw new Error('Run the PII scrub first so the compiler has a Workflow IR.');
  if (!ownedBy(draft, owner)) throw new Error('This draft belongs to another user. Run the scrub again to create your own.');
  const skin = SKINS.includes(payload?.skin) ? (payload.skin as OsSkin) : undefined;
  const cartridge = compileFromIR(draft.workflowIR, { domainPack: String(payload?.domainPack ?? draft.workflowIR.suggestedDomain), skin, roleTitle: payload?.roleTitle, embedUrl: payload?.embedUrl, includePitch: payload?.includePitch === true ? true : undefined, leadRole: typeof payload?.leadRole === 'string' ? payload.leadRole : undefined });
  const hasSop = draft.workflowIR.supplementalNotes.length > 0;
  const vis: FeedVisibility = draft.source === 'demo' && !hasSop ? {} : { restricted: true, ownerAccountId: owner, ...(draft.source === 'jira' ? { sourceJiraProject: draft.workflowIR.sourceProjectKey } : {}) };
  await appendFeed({ kind: 'mcp_call', title: `In-Jira compiler: ${cartridge.domainPack} · ${cartridge.osProfile.skin} · ${cartridge.tasks.length} Gherkin tasks`, status: 'info', draftId, ...vis });
  return finalizeAndVerify({ draftId, cartridge }, { liveProbe: true, persist: true, origin: 'compiled', ownerAccountId: owner });
});

define('saveVaultSecret', async ({ payload }) => {
  await requireJiraAdmin();
  const meta = await saveVaultSecret({
    varName: payload?.varName,
    value: payload?.value,
    provider: payload?.provider,
    traits: Array.isArray(payload?.traits) ? payload.traits : String(payload?.traits ?? '').split(','),
    model: typeof payload?.model === 'string' ? payload.model : undefined,
  });
  await appendFeed({ kind: 'system', title: `Vault: ${meta.varName} saved (${meta.provider}; encrypted KVS; value never shown)`, status: 'ok' });
  return meta;
});
define('setVaultModel', async ({ payload }) => {
  await requireJiraAdmin();
  const res = await setVaultModel(String(payload?.varName ?? ''), typeof payload?.model === 'string' ? payload.model : null);
  await appendFeed({ kind: 'system', title: `Vault: ${res.varName} model set to ${res.model}`, status: 'ok' });
  return res;
});
define('deleteVaultSecret', async ({ payload }) => {
  await requireJiraAdmin();
  const res = await deleteVaultSecret(String(payload?.varName ?? ''));
  await appendFeed({ kind: 'system', title: `Vault: ${res.varName} override removed`, status: 'info' });
  return res;
});
define('listVault', async () => listSecretVarNames());

define('listCartridges', async ({ context }) => visibleCartridges(context));
define('getCartridge', async ({ payload, context }) => loadCartridgeFor(payload?.cartridgeId, context));

define('npcRespond', async ({ payload, context }) => {
  const c = await loadCartridgeFor(payload?.cartridgeId, context);
  const draftId = (await compiledEntry(c.id))?.draftId || undefined;
  return npcRespond({
    cartridge: c,
    npcId: String(payload?.npcId ?? ''),
    userText: String(payload?.userText ?? ''),
    history: payload?.history,
    firedEvents: payload?.firedEvents,
    currentMood: payload?.currentMood,
    sceneFacts: payload?.sceneFacts,
    progressFacts: Array.isArray(payload?.progressFacts) ? payload.progressFacts : undefined,
    turnIndex: payload?.turnIndex,
    draftId,
  });
});
define('ttsSynthesize', async ({ payload, context }) => {
  const c = await loadCartridgeFor(payload?.cartridgeId, context);
  return ttsSynthesize({ cartridge: c, npcId: String(payload?.npcId ?? ''), text: String(payload?.text ?? ''), preferFemale: payload?.preferFemale === true });
});

define('evaluateAttempt', async ({ payload, context }) => {
  const c = await loadCartridgeFor(payload?.cartridgeId, context);
  const owner = accountOf(context);
  // The shift must have been started through logPlayerEvent by this account, for this cartridge.
  const session = owner === UNKNOWN_ACCOUNT ? undefined : await store().get<PlaySession>(`play:${owner}`);
  if (!session || session.sessionId !== String(payload?.sessionId ?? '') || session.cartridgeId !== c.id || Date.now() - session.startedAt > PLAY_SESSION_TTL_MS) {
    throw new Error('This shift was not registered with CareerForge or was already scored. Restart the simulation and play it again.');
  }
  await store().delete(`play:${owner}`); // single use: one session, one scorecard
  const serverElapsedSec = Math.max(0, Math.round((Date.now() - session.startedAt) / 1000));
  const stateMap = payload?.stateMap && typeof payload.stateMap === 'object' && !Array.isArray(payload.stateMap) ? payload.stateMap : {};
  const rawLog: Array<{ ts?: unknown }> = Array.isArray(payload?.eventLog) ? payload.eventLog.slice(-500) : [];
  // Client clocks can drift, so compare spans, not absolute times: events older than the
  // server-observed shift length (plus 60 s slack) before the last event cannot belong to it.
  const lastTs = Math.max(0, ...rawLog.map((e) => Number(e?.ts) || 0));
  const eventLog = rawLog.filter((e) => Number.isFinite(Number(e?.ts)) && Number(e?.ts) >= lastTs - (serverElapsedSec + 60) * 1000);
  const dialogue = Array.isArray(payload?.dialogue) ? payload.dialogue.slice(-500) : [];
  const mailSent = Array.isArray(payload?.mailSent) ? payload.mailSent.slice(-30) : [];
  const ticketComments = Array.isArray(payload?.ticketComments) ? payload.ticketComments.slice(-50) : [];
  const durationSec = Math.min(Number(payload?.durationSec) || 0, serverElapsedSec);
  let card: Scorecard;
  const draftId = (await compiledEntry(c.id))?.draftId || undefined;
  try {
    card = await evaluateAttempt({ cartridge: c, stateMap, eventLog: eventLog as never, transcript: textOrUndefined(payload?.transcript, 8000), dialogue, mailSent, ticketComments, durationSec, ownerAccountId: owner, draftId });
  } catch (e) {
    // Grading failed before a scorecard existed: give the session back so the trainee can retry.
    await store().set(`play:${owner}`, session).catch(() => undefined);
    throw e;
  }
  const access = await cartridgeAccess(c.id);
  await appendFeed({ kind: 'player', title: `Attempt scored: ${c.title} · ${card.overallScore}/100 (${card.verdict}) · Layer 2 ${card.layer2Source}`, status: card.verdict === 'PASS' ? 'ok' : 'warn', ...cartridgeVisibility(access, owner) });
  return card;
});
define('publishDebrief', async ({ payload, context }) => {
  const attemptId = String(payload?.attemptId ?? '');
  if (!ATTEMPT_RE.test(attemptId)) throw new Error('Attempt not found.');
  const card = await store().get<Scorecard>(`attempt:${attemptId}`);
  if (!card) throw new Error('Attempt not found.');
  const owner = accountOf(context);
  if (!ownedBy(card, owner)) throw new Error('Only the trainee who played this attempt can post it.');
  const res = await postScorecardComment(String(payload?.issueKey ?? '').trim().toUpperCase(), card, (await compiledEntry(card.cartridgeId))?.draftId || undefined);
  await appendFeed({ kind: 'mcp_call', title: `Scorecard posted to ${res.issueKey} as an ADF comment`, status: 'ok', restricted: true, ownerAccountId: owner, sourceJiraProject: res.issueKey.split('-')[0] });
  return res;
});

define('listExecutionFeed', async ({ context }) => {
  const cache: ProjectAccessCache = new Map();
  return { feed: await visibleFeed(context, 200, cache), latestVerification: await visibleLatestVerification(context, cache) };
});
define('getCatalog', async () => catalogSummary('all', await refreshPendingAssets().catch(() => [])));
define('fetchGeneratedAsset', async ({ payload }) => fetchGeneratedAssetChunk(String(payload?.glbModelId ?? ''), Number(payload?.chunk ?? 0)));
define('getContracts', async () => ({ tier1: await getTier1Menu(), domains: DOMAIN_INDEX }));
// Starting a shift opens a server-side play session (one per account, so KVS stays bounded).
// evaluateAttempt accepts only that session, once, and bounds duration and event span by the
// server clock. The title is built server-side from a known cartridge, so the feed takes no free text.
define('logPlayerEvent', async ({ payload, context }) => {
  const c = await loadCartridgeFor(payload?.cartridgeId, context).catch(() => null);
  const owner = accountOf(context);
  if (!c || owner === UNKNOWN_ACCOUNT) return false;
  const session: PlaySession = { sessionId: newId('play'), cartridgeId: c.id, startedAt: Date.now() };
  await store().set(`play:${owner}`, session);
  const access = await cartridgeAccess(c.id);
  await appendFeed({ kind: 'player', title: `Simulation started: ${c.title}`.slice(0, 120), status: 'info', ...cartridgeVisibility(access, owner) });
  return { sessionId: session.sessionId };
});

export const resolverHandler = resolver.getDefinitions();
