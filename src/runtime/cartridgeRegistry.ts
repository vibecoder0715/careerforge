import salesSample from '../samples/sample-sales-cartridge.json';
import analystSample from '../samples/sample-analyst-cartridge.json';
import { SimulationCartridgeSchema, type SimulationCartridge } from '../types/cartridge';
import { ensureCartridgeColors } from '../shared/colorPalette';
import { DOMAIN_INDEX, domainTemplate } from '../mcp/contractLoader';
import { store } from '../storage/store';
import type { CartridgeIndexEntry } from '../verifier/finalizeAndVerify';

// Console Engine cartridge library: the 2 pre-compiled judge smoke-test cartridges, the 11
// WORKFLOW.md starter templates (launchable directly), and every cartridge compiled into KVS.

const SAMPLES: SimulationCartridge[] = [salesSample, analystSample].map((c) => SimulationCartridgeSchema.parse(c));

function entryFor(c: SimulationCartridge, origin: CartridgeIndexEntry['origin']): CartridgeIndexEntry {
  return {
    id: c.id,
    title: c.title,
    domainPack: c.domainPack,
    skin: c.osProfile.skin,
    roomGlbId: c.world.roomGlbId,
    colorPalette: { primary: c.world.colorPalette.primary, secondary: c.world.colorPalette.secondary, accent: c.world.colorPalette.accent },
    gradingMode: c.evaluatorConfig.gradingMode,
    sourceIssueKeys: c.sourceIssueKeys,
    draftId: '',
    createdAt: 0,
    origin,
  };
}

export async function listCartridges(): Promise<CartridgeIndexEntry[]> {
  const compiled = (await store().get<CartridgeIndexEntry[]>('cartridges:index')) ?? [];
  const templates = DOMAIN_INDEX.map((d) => domainTemplate(d.id)).filter((c): c is SimulationCartridge => !!c).map((c) => entryFor(SimulationCartridgeSchema.parse(c), 'template'));
  return [...SAMPLES.map((c) => entryFor(c, 'sample')), ...compiled.filter((c) => c.origin === 'compiled'), ...templates];
}

/** Index entry of a compiled cartridge (owner + draftId for PII re-scans). */
export async function compiledEntry(id: string): Promise<CartridgeIndexEntry | undefined> {
  return ((await store().get<CartridgeIndexEntry[]>('cartridges:index')) ?? []).find((c) => c.id === id && c.origin === 'compiled');
}

export type CartridgeAccess = Pick<CartridgeIndexEntry, 'origin' | 'ownerAccountId' | 'sourceJiraProject' | 'sourceKind'>;

const isBundled = (id: string) => SAMPLES.some((c) => c.id === id) || DOMAIN_INDEX.some((d) => domainTemplate(d.id)?.id === id);

/**
 * Access fields for a cartridge id: bundled samples/templates are public; a stored build uses its
 * index entry or, once evicted from the capped index, the copy saved with its value.
 */
export async function cartridgeAccess(id: string): Promise<CartridgeAccess | undefined> {
  const safe = String(id ?? '');
  if (isBundled(safe)) return { origin: 'sample' };
  const entry = await compiledEntry(safe);
  if (entry) return entry;
  if (!/^[A-Za-z0-9_.\-]{1,80}$/.test(safe)) return undefined;
  const v = await store().get<Record<string, unknown>>(`cartridge:${safe}`);
  if (!v) return undefined;
  const str = (x: unknown) => (typeof x === 'string' && x ? x : undefined);
  return {
    // A value without an origin predates access fields: treat it as a build (owner-only).
    origin: v.origin === 'sample' || v.origin === 'template' ? v.origin : 'compiled',
    ownerAccountId: str(v.ownerAccountId),
    sourceKind: v.sourceKind === 'jira' || v.sourceKind === 'demo' ? v.sourceKind : undefined,
    sourceJiraProject: str(v.sourceProjectKey),
  };
}

export async function getCartridge(id: string): Promise<SimulationCartridge | null> {
  const safe = String(id ?? '');
  const sample = SAMPLES.find((c) => c.id === safe);
  if (sample) return JSON.parse(JSON.stringify(sample));
  const tpl = DOMAIN_INDEX.map((d) => domainTemplate(d.id)).find((c) => c?.id === safe);
  if (tpl) return SimulationCartridgeSchema.parse(tpl);
  if (!/^[A-Za-z0-9_.\-]{1,80}$/.test(safe)) return null;
  const stored = await store().get<SimulationCartridge>(`cartridge:${safe}`);
  // z.object strips unknown keys, so the stored access fields (origin, ownerAccountId, ...) never reach the UI.
  return stored ? SimulationCartridgeSchema.parse(ensureCartridgeColors(stored)) : null;
}
