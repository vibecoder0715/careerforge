// Deterministic local backend for `vite preview`. Builder features (Jira harvest, PII scrub,
// Vault, MCP) and compiled simulations run inside Atlassian Jira via Forge resolvers.
import catalog from '@skills/realistic-3d-assets/references/glb-catalog.json';
import type { Scorecard, SimulationCartridge, WorkspaceState } from './types';

const templates = import.meta.glob('../../../skills/domains/*/*.cartridge.json', { eager: true, import: 'default' }) as Record<string, SimulationCartridge>;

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
      cartridges: [],
      feed: [],
      latestVerification: null,
      latestDraftId: null,
      domains: Object.values(templates).map((t) => ({ id: t.domainPack, label: t.title, grading: t.evaluatorConfig.gradingMode ?? 'STRICT' })),
    };
  },
  async listCartridges() {
    return [];
  },
  async getCartridge(): Promise<SimulationCartridge> {
    throw new Error('Cartridge not found');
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
  async npcRespond(): Promise<never> {
    throw new Error('Cartridge not found');
  },
  async ttsSynthesize() {
    return { fallback: 'browser', reason: 'standalone mode' };
  },
  async evaluateAttempt(): Promise<Scorecard> {
    throw new Error('Cartridge not found');
  },
};
