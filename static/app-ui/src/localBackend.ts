// Deterministic local backend for `vite preview` and a future standalone web player. It plays the
// bundled cartridges with scripted NPC fallbacks and a deterministic Layer 1/Layer 2 scorecard.
// Builder features (Jira harvest, PII scrub, Vault, MCP) need Jira and are not emulated here.
import catalog from '@skills/realistic-3d-assets/references/glb-catalog.json';
import salesSample from '../../../src/samples/sample-sales-cartridge.json';
import analystSample from '../../../src/samples/sample-analyst-cartridge.json';
import { runLayer1, vfsBaseline, activityCap, type SessionEvent, type StateMap } from '@shared/evaluation';
import { ensureCartridgeColors } from '@shared/colorPalette';
import { scriptedFallbackReply, simplifySpokenText, toDisplaySpans } from '@shared/inobCore';
import type { CartridgeIndexEntry, Scorecard, SimulationCartridge, WorkspaceState } from './types';

const templates = import.meta.glob('../../../skills/domains/*/*.cartridge.json', { eager: true, import: 'default' }) as Record<string, SimulationCartridge>;
const withDefaults = (c: SimulationCartridge): SimulationCartridge =>
  ensureCartridgeColors({
    ...c,
    world: { ...c.world, screenMountPropId: c.world.screenMountPropId ?? 'meeting_screen' },
    evaluatorConfig: { ...c.evaluatorConfig, gradingMode: c.evaluatorConfig.gradingMode ?? 'STRICT', passingScore: c.evaluatorConfig.passingScore ?? 70 },
  });
const LIBRARY: Array<{ c: SimulationCartridge; origin: CartridgeIndexEntry['origin'] }> = [
  { c: withDefaults(salesSample as SimulationCartridge), origin: 'sample' },
  { c: withDefaults(analystSample as SimulationCartridge), origin: 'sample' },
  ...Object.values(templates).map((c) => ({ c: withDefaults(c), origin: 'template' as const })),
];
const entry = ({ c, origin }: (typeof LIBRARY)[number]): CartridgeIndexEntry => ({
  id: c.id,
  title: c.title,
  domainPack: c.domainPack,
  skin: c.osProfile.skin,
  roomGlbId: c.world.roomGlbId,
  colorPalette: { primary: c.world.colorPalette.primary, secondary: c.world.colorPalette.secondary, accent: c.world.colorPalette.accent },
  gradingMode: c.evaluatorConfig.gradingMode ?? 'STRICT',
  sourceIssueKeys: c.sourceIssueKeys,
  draftId: '',
  createdAt: 0,
  origin,
});
const find = (id: unknown) => {
  const hit = LIBRARY.find((x) => x.c.id === id);
  if (!hit) throw new Error('Cartridge not found');
  return JSON.parse(JSON.stringify(hit.c)) as SimulationCartridge;
};

// The raw glb-catalog.json is keyed by id; getCatalog flattens it like the Forge resolver does.
const CATALOG = catalog as unknown as {
  rooms?: Record<string, { label: string; anchors?: Record<string, unknown> }>;
  props?: Record<string, { label: string; placement: string; screen?: unknown; standIn?: boolean }>;
  characters?: Record<string, { label: string; dress?: string }>;
  actions?: Record<string, unknown>;
};

const VAULT_NAMES: Array<[string, string, string[]]> = [
  ['KEY_1', 'gemini', ['npc_dialogue', 'low_latency']],
  ['KEY_2', 'gemini', ['rubric_grading', 'transcript_eval', 'failover']],
  ['KEY_NPC_FAST', 'gemini', ['npc_dialogue', 'low_latency']],
  ['KEY_EVALUATOR', 'gemini', ['rubric_grading', 'transcript_eval']],
  ['KEY_TTS_VOICE', 'elevenlabs', ['character_voice']],
  ['KEY_3D_TRIPO', 'tripo', ['realistic_glb_gen']],
  ['KEY_3D_MESHY', 'meshy', ['realistic_glb_gen']],
];

export const localBackend = {
  async getWorkspaceState(): Promise<WorkspaceState> {
    return {
      module: 'standalone',
      issueKey: null,
      projectKey: null,
      mcp: { appId: null, url: 'https://mcp.atlassian.com/forge/<app-uuid>' },
      vault: {
        availableKeys: VAULT_NAMES.map(([varName, provider, traits]) => ({ varName, provider, model: 'n/a', traits, configured: false })),
        // Mirrors ELEMENTS in src/vault/secretVault.ts (that module is server-only).
        elements: [
          { element: 'npc_dialogue', fields: 'inobCharacters[].secretRef + fallbackSecretRefs[<=3]', providers: ['gemini', 'openai'], configured: [], unset: ['KEY_1', 'KEY_2', 'KEY_NPC_FAST', 'KEY_EVALUATOR'] },
          { element: 'evaluator', fields: 'evaluatorConfig.secretRef + fallbackSecretRefs[<=3]', providers: ['gemini', 'openai'], configured: [], unset: ['KEY_1', 'KEY_2', 'KEY_NPC_FAST', 'KEY_EVALUATOR'] },
          { element: 'character_voice', fields: 'inobCharacters[].ttsSecretRef + ttsFallbackSecretRefs[<=2]', providers: ['elevenlabs'], configured: [], unset: ['KEY_TTS_VOICE'] },
          { element: 'asset_3d', fields: 'generate-realistic-3d-asset secretRef', providers: ['tripo', 'meshy'], configured: [], unset: ['KEY_3D_TRIPO', 'KEY_3D_MESHY'] },
        ],
        rule: 'Reference ONLY varName in secretRef fields.',
      },
      cartridges: LIBRARY.map(entry),
      feed: [],
      latestVerification: null,
      latestDraftId: null,
      domains: Object.values(templates).map((t) => ({ id: t.domainPack, label: t.title, grading: t.evaluatorConfig.gradingMode ?? 'STRICT' })),
    };
  },
  async listCartridges() {
    return LIBRARY.map(entry);
  },
  async getCartridge(p: Record<string, unknown>) {
    return find(p.cartridgeId);
  },
  // Same shape as catalogSummary in src/catalog/glbCatalog.ts (no generated assets in standalone mode).
  async getCatalog(p: Record<string, unknown> = {}) {
    const want = String(p.category ?? 'all').toLowerCase();
    const rooms = Object.entries(CATALOG.rooms ?? {}).map(([id, r]) => ({ id, label: r.label, anchors: Object.keys(r.anchors ?? {}) }));
    const props = Object.entries(CATALOG.props ?? {}).map(([id, x]) => ({ id, label: x.label, placement: x.placement, screen: !!x.screen, standIn: !!x.standIn }));
    const characters = Object.entries(CATALOG.characters ?? {}).map(([id, c]) => ({ id, label: c.label, dress: c.dress }));
    return {
      ...(want === 'all' || want === 'rooms' ? { rooms } : {}),
      ...(want === 'all' || want === 'props' ? { props } : {}),
      ...(want === 'all' || want === 'characters' ? { characters } : {}),
      actions: Object.keys(CATALOG.actions ?? {}),
    };
  },
  async listVault() {
    return (await localBackend.getWorkspaceState()).vault;
  },
  async listExecutionFeed() {
    return { feed: [], latestVerification: null };
  },
  async logPlayerEvent() {
    return true;
  },
  async npcRespond(p: Record<string, unknown>) {
    const c = find(p.cartridgeId);
    const npc = c.inobCharacters.find((n) => n.id === p.npcId);
    if (!npc) throw new Error('Unknown NPC');
    const history = Array.isArray(p.history) ? p.history : [];
    const turnIndex = typeof p.turnIndex === 'number' && Number.isSafeInteger(p.turnIndex) && p.turnIndex >= 0 ? p.turnIndex : history.length;
    const reply = simplifySpokenText(scriptedFallbackReply(npc, String(p.userText ?? ''), (p.firedEvents as string[]) ?? [], turnIndex));
    return { npcId: npc.id, spokenText: reply, display: toDisplaySpans(reply), action: 'talk', mood: (p.currentMood as string) ?? npc.initialMood, source: 'scripted', note: 'standalone mode' };
  },
  async ttsSynthesize() {
    return { fallback: 'browser', reason: 'standalone mode' };
  },
  async evaluateAttempt(p: Record<string, unknown>): Promise<Scorecard> {
    const c = find(p.cartridgeId);
    const log = (p.eventLog as SessionEvent[]) ?? [];
    const l1 = runLayer1(c.tasks, (p.stateMap as StateMap) ?? {}, log, vfsBaseline(c.osProfile.vfsFiles));
    const dialogue = (p.dialogue as Array<{ speaker: string; text: string }>) ?? [];
    const transcriptWords = String(p.transcript ?? '').split(/\s+/).filter(Boolean).length;
    // Same evidence rules as the Forge evaluator: empty turns do not count, no evidence scores 0.
    const cap = activityCap(l1, dialogue.filter((d) => d.speaker === 'trainee' && String(d.text ?? '').trim()).length, transcriptWords);
    const supportive = c.evaluatorConfig.gradingMode === 'SUPPORTIVE_PERMISSIVE';
    const competencies = c.evaluatorConfig.competencies.map((k) => ({ name: k.name, weight: k.weight, score: Math.min(cap, Math.round((supportive ? 45 : 25) + 0.5 * l1.deterministicScore)), rationale: 'Deterministic standalone scoring.' }));
    const weighted = Math.round(competencies.reduce((s, k) => s + k.score * k.weight, 0) / 100);
    const overallScore = cap === 0 ? 0 : Math.round(0.5 * l1.deterministicScore + 0.5 * weighted);
    return {
      attemptId: `attempt_local${Date.now().toString(36)}`,
      cartridgeId: c.id,
      cartridgeTitle: c.title,
      gradingMode: c.evaluatorConfig.gradingMode ?? 'STRICT',
      passingScore: c.evaluatorConfig.passingScore ?? 70,
      overallScore,
      verdict: overallScore >= (c.evaluatorConfig.passingScore ?? 70) ? 'PASS' : 'NEEDS_PRACTICE',
      layer1: { deterministicScore: l1.deterministicScore, passedTasks: l1.passedTasks, failedTasks: l1.failedTasks, perTask: l1.perTask.map((t) => ({ id: t.id, title: t.title, passed: t.passed, weight: t.weight, evidence: t.evidence })) },
      competencies,
      strengths: cap === 0 ? ['You opened the simulation and saw the workplace.'] : l1.perTask.filter((t) => t.passed).slice(0, 3).map((t) => `You completed: ${t.title}.`),
      coaching: l1.perTask.filter((t) => !t.passed).slice(0, 3).map((t) => `Next: ${t.title}.`),
      debrief: cap === 0 ? 'We did not see any work yet, so there is nothing to score. Try one full shift and the scorecard will show your real strengths.' : `Standalone mode scored ${l1.passedTasks.length} of ${l1.perTask.length} tasks. Open CareerForge inside Jira for the AI evaluator.`,
      layer2Source: 'deterministic_fallback',
      createdAt: Date.now(),
    };
  },
};
