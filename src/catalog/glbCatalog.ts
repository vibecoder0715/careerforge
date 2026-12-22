import catalogJson from '../../skills/realistic-3d-assets/references/glb-catalog.json';
import { store } from '../storage/store';

// Authoritative realistic GLB catalog (skills/realistic-3d-assets/references/glb-catalog.json)
// plus the KVS registry of assets generated through generate-realistic-3d-asset.

export interface CatalogRoom {
  label: string;
  shell?: string;
  procedural?: Record<string, unknown>;
  anchors: Record<string, { position: number[] }>;
  slots?: Record<string, Array<{ position: number[]; rotationY?: number }>>;
  fixtures?: unknown[];
}
export interface CatalogProp { label: string; file: string; placement: string; screen?: unknown; standIn?: boolean }
export interface CatalogCharacter { label: string; file: string; dress?: string }
export interface GlbCatalog {
  rooms: Record<string, CatalogRoom>;
  props: Record<string, CatalogProp>;
  characters: Record<string, CatalogCharacter>;
  actions: Record<string, string>;
}

export const GLB_CATALOG = catalogJson as unknown as GlbCatalog;

export interface GeneratedAsset {
  assetId: string;
  glbModelId: string;
  category: 'prop' | 'character';
  provider: 'tripo' | 'meshy';
  /** Vault variable that created the task; polling uses the same key (name only, never a value). */
  secretRef?: string;
  status: 'PENDING' | 'READY' | 'FAILED';
  taskId: string;
  promptAlias: string;
  remoteUrl?: string;
  /** When the provider deletes the output (Meshy: 3 days after the task finishes). Unset = no known expiry. */
  expiresAt?: number;
  /** Size of the downloaded GLB, recorded on the first successful download. */
  sizeBytes?: number;
  /** Why a READY asset was later marked FAILED (expired link, too large). */
  failureReason?: string;
  createdAt: number;
  updatedAt: number;
}

export async function generatedRegistry(): Promise<GeneratedAsset[]> {
  return (await store().get<GeneratedAsset[]>('gen3d:registry')) ?? [];
}

/** READY and not past its provider expiry: the only state Gate 2 and wire-inob may accept. */
export function isUsableGenerated(a: GeneratedAsset, now = Date.now()): boolean {
  return a.status === 'READY' && !(typeof a.expiresAt === 'number' && a.expiresAt <= now);
}

/** Status shown in catalog listings: a READY asset past its expiry is reported as EXPIRED. */
function listedStatus(a: GeneratedAsset): GeneratedAsset['status'] | 'EXPIRED' {
  return a.status === 'READY' && !isUsableGenerated(a) ? 'EXPIRED' : a.status;
}

export function roomAnchors(roomId: string): string[] {
  return Object.keys(GLB_CATALOG.rooms[roomId]?.anchors ?? {});
}

export function propHasScreen(propId: string): boolean {
  return !!GLB_CATALOG.props[propId]?.screen;
}

export function catalogSummary(category: string | undefined, generated: GeneratedAsset[] = []) {
  const want = String(category ?? 'all').toLowerCase();
  const rooms = Object.entries(GLB_CATALOG.rooms).map(([id, r]) => ({ id, label: r.label, anchors: Object.keys(r.anchors) }));
  const props = [
    ...Object.entries(GLB_CATALOG.props).map(([id, p]) => ({ id, label: p.label, placement: p.placement, screen: !!p.screen, standIn: !!p.standIn })),
    ...generated.filter((g) => g.category === 'prop').map((g) => ({ id: g.glbModelId, label: `Generated (${g.provider})`, placement: 'floor', screen: false, standIn: false, status: listedStatus(g) })),
  ];
  const characters = [
    ...Object.entries(GLB_CATALOG.characters).map(([id, c]) => ({ id, label: c.label, dress: c.dress })),
    ...generated.filter((g) => g.category === 'character').map((g) => ({ id: g.glbModelId, label: `Generated (${g.provider})`, dress: 'generated', status: listedStatus(g) })),
  ];
  return {
    ...(want === 'all' || want === 'rooms' ? { rooms } : {}),
    ...(want === 'all' || want === 'props' ? { props } : {}),
    ...(want === 'all' || want === 'characters' ? { characters } : {}),
    actions: Object.keys(GLB_CATALOG.actions),
    rule: 'Use catalog ids only. A screenMountPropId must be one of activePropIds with screen=true. Each anchorId must belong to world.roomGlbId.',
  };
}
