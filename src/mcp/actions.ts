// The 10 shared Forge actions exposed through rovo:mcp (external MCP harnesses) and rovo:agent
// (in-Jira Sim Architect). Every response is PII-aliased, contains no secret values and appends a
// live event to the execution feed.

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
import { MAX_CARTRIDGE_BYTES, finalizeAndVerify, secretRefErrors } from '../verifier/finalizeAndVerify';
import { verifyTaskDag } from '../verifier/dagVerifier';
import { validateNpcColors } from '../shared/colorPalette';
import { catalogSummary, GLB_CATALOG, generatedRegistry, isUsableGenerated } from '../catalog/glbCatalog';
import { DOMAIN_IDS, domainTemplate, fetchTier2Contracts, getTier1Menu } from './contractLoader';
import { generateRealistic3dAsset, refreshPendingAssets } from './assetGen3d';
import { appendFeed, type FeedVisibility } from './feed';
import { store } from '../storage/store';
import { compiledEntry } from '../runtime/cartridgeRegistry';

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
  const useDemo = opts.useDemoWorkspace === true || (!projectKey && !issueKeys.length);
  let raw: RawContextInput;
  if (useDemo) raw = buildDemoWorkspace();
  else {
    raw = await harvestJira({ projectKey, issueKeys });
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
  const res = await extractContext({
    projectKey: i.projectKey as string | undefined,
    issueKeys: i.issueKeys as string | undefined,
    useDemoWorkspace: truthy(i.useDemoWorkspace),
    supplementalText: typeof i.supplementalText === 'string' ? i.supplementalText : undefined,
    cloudId: cloudId ?? p?.context?.cloudId,
    ownerAccountId: owner,
  });
  // MCP response: compact IR only (no raw excerpt, no full scrubbed narrative) for token efficiency.
  return {
    draftId: res.draftId,
    workflowIR: res.workflowIR,
    telemetry: res.telemetry,
    aliasPreviewDiff: res.aliasPreviewDiff,
    teamworkGraph: res.teamworkGraph,
    nextStep: 'Call list-tier1-menu and list-secret-var-names, check the 4-item sufficiency list, then fetch-tier2-skill-contract with moduleIds like "intake-router,os-windows,inob-wiring,realistic-3d,<one occ-* id or custom>".',
  };
}

export async function listTier1Menu() {
  const menu = await getTier1Menu();
  await appendFeed({ kind: 'skill_loaded', title: `Tier 1 menu loaded (~${menu.estimatedTokens} tokens, 11 domain templates NOT loaded)`, status: 'ok', tokens: menu.estimatedTokens });
  return menu;
}

export async function fetchTier2SkillContract(p: ActionPayload) {
  const res = await fetchTier2Contracts(String(inputsOf(p).moduleIds ?? ''));
  for (const m of res.loaded) await appendFeed({ kind: 'skill_loaded', title: `Tier 2 module loaded: ${m.id} (~${m.tokens} tokens)`, status: 'ok', tokens: m.tokens });
  if (res.errors.length) await appendFeed({ kind: 'skill_loaded', title: `Tier 2 unknown module ids: ${res.errors.map((e) => e.id).join(', ')}`, status: 'warn' });
  await appendFeed({ kind: 'mcp_call', title: `fetch-tier2-skill-contract: ${res.loaded.length} module(s), ${res.skippedDomainTemplates} domain templates skipped (0 tokens)`, status: 'info', tokens: res.totalTokens });
  return res;
}

export async function listSecretNames() {
  const res = await listSecretVarNames();
  await appendFeed({ kind: 'mcp_call', title: `list-secret-var-names: ${res.availableKeys.filter((k) => k.configured).length}/${res.availableKeys.length} configured (names + traits only)`, status: 'ok' });
  return res;
}

export async function listRealisticGlbCatalog(p: ActionPayload) {
  const registry = await refreshPendingAssets().catch(() => generatedRegistry());
  const res = catalogSummary(String(inputsOf(p).category ?? 'all'), await registry);
  await appendFeed({ kind: 'mcp_call', title: `list-realistic-glb-catalog (${String(inputsOf(p).category ?? 'all')})`, status: 'ok' });
  return res;
}

export async function generateRealistic3d(p: ActionPayload) {
  const i = inputsOf(p);
  const res = await generateRealistic3dAsset({ prompt: String(i.prompt ?? ''), secretRef: String(i.secretRef ?? ''), category: String(i.category ?? 'prop') });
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
  const json = input.value;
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
    next: 'Stage characters with wire-inob-characters. Then call finalize-and-verify with draftId; send cartridgeJson with world, tasks, evaluatorConfig and metadata, or omit it to let the in-Jira compiler fill those from the Workflow IR. Staged slots are merged in either way.',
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
  const json = input.value;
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
    if (String(n.systemPrompt ?? '').length > 900) errors.push({ gate: 'BRAIN_3D_PROBE', path: `inobCharacters[${idx}].systemPrompt`, code: 'PROMPT_CAP_EXCEEDED', fix: 'Trim to 900 characters.' });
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
  const res = await finalizeAndVerify({ draftId: d.draftId, cartridgeJson: i.cartridgeJson }, { liveProbe: true, persist: true, origin: 'compiled', ownerAccountId: d.owner });
  if (res.status === 'PASS') {
    return {
      ...res,
      report: 'Reply to the user in 4-6 plain sentences: done status, role and OS skin, the Gherkin tasks, token savings %, and the next step: open CareerForge Studio in the Jira project sidebar, go to Simulations and press Play.',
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
