import { SimulationCartridgeSchema, type SimulationCartridge } from '../types/cartridge';
import { ensureCartridgeColors } from '../shared/colorPalette';
import { store } from '../storage/store';
import type { CartridgeIndexEntry } from '../verifier/finalizeAndVerify';

// Compiled cartridge library stored in Forge KVS.

export async function listCartridges(): Promise<CartridgeIndexEntry[]> {
  const compiled = (await store().get<CartridgeIndexEntry[]>('cartridges:index')) ?? [];
  return compiled.filter((c) => c.origin === 'compiled');
}

/** Index entry of a compiled cartridge (owner + draftId for PII re-scans). */
export async function compiledEntry(id: string): Promise<CartridgeIndexEntry | undefined> {
  return ((await store().get<CartridgeIndexEntry[]>('cartridges:index')) ?? []).find((c) => c.id === id && c.origin === 'compiled');
}

export type CartridgeAccess = Pick<CartridgeIndexEntry, 'origin' | 'ownerAccountId' | 'sourceJiraProject' | 'sourceKind'>;

/**
 * Access fields for a cartridge id: a stored build uses its index entry or, once evicted from the
 * capped index, the copy saved with its value.
 */
export async function cartridgeAccess(id: string): Promise<CartridgeAccess | undefined> {
  const safe = String(id ?? '');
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
  if (!/^[A-Za-z0-9_.\-]{1,80}$/.test(safe)) return null;
  const stored = await store().get<SimulationCartridge>(`cartridge:${safe}`);
  // z.object strips unknown keys, so the stored access fields (origin, ownerAccountId, ...) never reach the UI.
  return stored ? SimulationCartridgeSchema.parse(ensureCartridgeColors(stored)) : null;
}
