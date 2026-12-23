import { CAREERFORGE_URL } from './prompts';
// Local backend for standalone Vite / local player preview. Builder features (Jira harvest, PII
// scrub, Vault, MCP) run inside Atlassian Jira via Forge resolvers. Live AI brain is required for
// colleague dialogue and non-zero competency evaluation (no scripted fallbacks or synthetic grading).
import { runLayer1, activityCap, vfsBaseline, type SessionEvent, type StateMap } from '@shared/evaluation';
import { toDisplaySpans } from '@shared/inobCore';
import { SimulationCartridgeSchema } from '@cf/types/cartridge';
import type { NpcTurnOutput, CartridgeIndexEntry } from './types';
import catalog from '@skills/realistic-3d-assets/references/glb-catalog.json';
import type { Scorecard, SimulationCartridge, WorkspaceState } from './types';

const templates = import.meta.glob('../../../skills/domains/*/*.cartridge.json', { eager: true, import: 'default' }) as Record<string, SimulationCartridge>;

const library = new Map(Object.values(templates).map(c => [c.id, c]));
export function importCartridge(value: unknown) {
  const c = SimulationCartridgeSchema.parse(value);
  library.set(c.id, c);
  return c;
}
function lookup(id: unknown) {
  const c = library.get(String(id));
  if (!c) throw new Error('Select a bundled simulation or open a verified cartridge.');
  return c;
}
function entries(): CartridgeIndexEntry[] {
  return Array.from(library.values(), c => ({
    id: c.id, title: c.title, domainPack: c.domainPack, skin: c.osProfile.skin,
    roomGlbId: c.world.roomGlbId, colorPalette: c.world.colorPalette,
    gradingMode: c.evaluatorConfig.gradingMode, sourceIssueKeys: c.sourceIssueKeys,
    draftId: '', createdAt: 0, origin: Object.values(templates).includes(c) ? 'template' : 'compiled',
  }));
}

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

export const brain = typeof window !== 'undefined' && window.location.origin === 'http://127.0.0.1:5194'
  ? new URLSearchParams(window.location.search).get('brain') : null;
const HAS_LIVE_BRAIN = brain === 'local' || brain === 'forge';

async function requestBrain<T = Record<string, unknown>>(op: string, payload: Record<string, unknown>, cartridge: SimulationCartridge): Promise<T> {
  const res = await fetch('/api/practice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ op, payload, cartridge }),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data?.error || 'Live AI request failed. Check the local player server and retry.');
  return data;
}

export const localBackend = {
  async getWorkspaceState(): Promise<WorkspaceState> {
    return {
      module: 'standalone',
      issueKey: null,
      projectKey: null,
      mcp: { appId: null, url: CAREERFORGE_URL },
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
      cartridges: entries(),
      feed: [],
      latestVerification: null,
      latestDraftId: null,
      domains: Object.values(templates).map((t) => ({ id: t.domainPack, label: t.title, grading: t.evaluatorConfig.gradingMode ?? 'STRICT' })),
    };
  },
  async listCartridges() {
    return entries();
  },
  async getCartridge(p: Record<string, unknown>): Promise<SimulationCartridge> {
    return structuredClone(lookup(p.cartridgeId));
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
  async npcRespond(p: Record<string, unknown>): Promise<NpcTurnOutput> {
    const c = lookup(p.cartridgeId);
    const npc = c.inobCharacters.find(n => n.id === p.npcId);
    if (!npc) throw new Error('Unknown colleague');
    if (!HAS_LIVE_BRAIN) {
      throw new Error('Live AI brain required for colleague dialogue. Launch the player with `npm run play -- local` or `npm run play -- forge` (or play inside Jira).');
    }
    const turn = await requestBrain<NpcTurnOutput>('npcRespond', p, c);
    return { ...turn, display: toDisplaySpans(turn.spokenText) };
  },
  async ttsSynthesize() {
    return { fallback: 'browser', reason: 'standalone mode' };
  },
  async evaluateAttempt(p: Record<string, unknown>): Promise<Scorecard> {
    const c = lookup(p.cartridgeId);
    if (HAS_LIVE_BRAIN) return requestBrain<Scorecard>('evaluateAttempt', p, c);
    const cfg = c.evaluatorConfig;
    const layer1 = runLayer1(c.tasks, (p.stateMap ?? {}) as StateMap, (p.eventLog ?? []) as SessionEvent[], vfsBaseline(c.osProfile.vfsFiles));
    const turns = ((p.dialogue ?? []) as Array<{ speaker: string; text: string }>).filter(d => d.speaker === 'trainee' && d.text.trim());
    const transcript = String(p.transcript ?? '');
    const cap = activityCap(layer1, turns.length, transcript.match(/\S+/g)?.length ?? 0);
    if (cap === 0) {
      return {
        cartridgeId: c.id,
        cartridgeTitle: c.title,
        attemptId: crypto.randomUUID(),
        createdAt: Date.now(),
        gradingMode: cfg.gradingMode,
        passingScore: cfg.passingScore,
        overallScore: 0,
        verdict: 'NEEDS_PRACTICE',
        layer1,
        competencies: cfg.competencies.map(({ name, weight }) => ({ name, weight, score: 0, rationale: 'No activity was recorded in this shift yet.' })),
        layer2Source: 'zero_activity',
        strengths: ['You opened the simulation and explored the workplace.'],
        coaching: ['Complete at least one task or conversation with a connected AI backend for evaluation.'],
        debrief: 'No shift work was recorded yet, so Layer 1 scored 0/100 and no AI evaluation ran.',
      };
    }
    throw new Error('Live AI evaluation required (Layer 1 deterministic score is ' + layer1.deterministicScore + '%). Run `npm run play -- local` or `npm run play -- forge` (or play inside Jira) to score your work with real AI.');
  },
};
