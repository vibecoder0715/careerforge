import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import catalogJson from '@skills/realistic-3d-assets/references/glb-catalog.json';
import { call } from '../api';

// Asset access for the cartridge-driven engine. Every URL resolves against document.baseURI
// (Forge serves Custom UI from a sub-path). Bundled studio/hospital GLBs are Meshopt-compressed;
// models/custom/*.glb are standard binary glTF 2.0 assets.

export interface Fit { height?: number; width?: number; depth?: number; max?: number; scale?: number }
export interface FixtureSpec { file: string; position: number[]; rotationY?: number; fit?: Fit; scale?: number; collide?: boolean; standIn?: string }
export interface Slot { position: number[]; rotationY?: number }
export interface RoomSpec {
  label: string;
  shell?: string;
  procedural?: { width: number; depth: number; height: number; floor: string; floorRepeat: number[]; floorTint: string; wallColor: string; ceilingColor: string; panelColor: string };
  lighting: 'office' | 'clinical' | 'lab' | 'soc' | 'industrial';
  spawn: number[];
  spawnYaw: number;
  fixtures?: FixtureSpec[];
  anchors: Record<string, { position: number[] }>;
  slots: { wall?: Slot[]; table?: Slot[]; floor?: Slot[] };
}
export interface ShellSpec { file: string; bounds: { minX: number; maxX: number; minZ: number; maxZ: number }; height: number; background: string; walls: Array<{ from: number[]; to: number[]; thickness: number }>; fixtures: FixtureSpec[] }
export interface PropSpec {
  label: string;
  file: string;
  placement: 'wall' | 'table' | 'floor';
  fit?: Fit;
  scale?: number;
  wallOffsetY?: number;
  standIn?: boolean;
  screen?: { width?: number; height?: number; offset?: number[]; fromBounds?: boolean; widthPct?: number; heightPct?: number; centerYPct?: number; laptopLid?: boolean };
}
export interface CharacterSpec { label: string; file: string; dress?: string; voice?: { preferFemale: boolean; pitch: number; rate: number } }
export interface Catalog {
  shells: Record<string, ShellSpec>;
  rooms: Record<string, RoomSpec>;
  props: Record<string, PropSpec>;
  characters: Record<string, CharacterSpec>;
  actions: Record<string, string>;
  playerAvatar: string;
}
export const CATALOG = catalogJson as unknown as Catalog;
export const assetUrl = (rel: string) => new URL(rel.replace(/^\//, './'), document.baseURI).href;

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
type Parsed = { scene: THREE.Group; animations: THREE.AnimationClip[] };

/** One decode per file per stage; clones share geometry and materials. */
export class ModelCache {
  private files = new Map<string, Promise<Parsed>>();
  disposed = false;
  failures: string[] = [];

  load(file: string): Promise<Parsed> {
    let p = this.files.get(file);
    if (!p) {
      const doubleSidedMesh = /player-workstation|hi3d-|conference-table-set/i.test(file);
      p = (file.startsWith('gen_') ? loadGenerated(file, () => this.disposed) : loader.loadAsync(assetUrl(file)).then((g) => ({ scene: g.scene, animations: g.animations }))).then((g) => {
        g.scene.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          m.castShadow = !mats.some((x) => x.transparent);
          m.receiveShadow = true;
          for (const mat of mats as THREE.MeshStandardMaterial[]) {
            // Hi3D exports metallic=1 and inverted top-face normals on desk slabs: damp metalness
            // and render DoubleSide so desk surfaces have zero transparent polygon holes or ray misses.
            if (typeof mat.metalness === 'number') mat.metalness = Math.min(mat.metalness, doubleSidedMesh ? 0.35 : 0.72);
            if (doubleSidedMesh && !mat.transparent) mat.side = THREE.DoubleSide;
          }
        });
        return g;
      });
      p.catch(() => this.failures.push(file));
      this.files.set(file, p);
    }
    return p;
  }

  async instance(file: string): Promise<THREE.Group> {
    const { scene } = await this.load(file);
    return scene.clone(true);
  }
}

async function loadGenerated(glbModelId: string, cancelled: () => boolean): Promise<Parsed> {
  const first = await call<{ base64: string; chunks: number } | { error: string }>('fetchGeneratedAsset', { glbModelId, chunk: 0 });
  if ('error' in first) throw new Error(first.error);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const push = (b64: string) => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let j = 0; j < bin.length; j++) arr[j] = bin.charCodeAt(j);
    chunks.push(arr);
    total += arr.length;
  };
  push(first.base64);
  for (let i = 1; i < Math.min(first.chunks, 12); i++) {
    // Each chunk is a resolver invocation: stop downloading once the stage is gone.
    if (cancelled()) throw new Error('stage closed');
    const next = await call<{ base64: string } | { error: string }>('fetchGeneratedAsset', { glbModelId, chunk: i });
    if ('error' in next) throw new Error(next.error);
    push(next.base64);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.length;
  }
  const g = await loader.parseAsync(bytes.buffer, '');
  return { scene: g.scene, animations: g.animations };
}

/** Scale uniformly to the chosen bounding dimension, re-centre the footprint on the origin and put the base on y=0. */
export function fitObject(model: THREE.Object3D, fit?: Fit, rotationY = 0, extraScale = 1): { root: THREE.Group; size: THREE.Vector3 } {
  const inner = new THREE.Group();
  inner.add(model);
  inner.rotation.y = rotationY;
  const root = new THREE.Group();
  root.add(inner);
  root.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  let s = 1;
  if (fit?.scale) s = fit.scale;
  else if (fit?.height && size.y > 0) s = fit.height / size.y;
  else if (fit?.width && size.x > 0) s = fit.width / size.x;
  else if (fit?.depth && size.z > 0) s = fit.depth / size.z;
  else if (fit?.max) s = fit.max / Math.max(size.x, size.y, size.z);
  inner.scale.setScalar(s * extraScale);
  root.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(root);
  const c = box.getCenter(new THREE.Vector3());
  if (fit) inner.position.set(-c.x, -box.min.y, -c.z);
  root.updateMatrixWorld(true);
  return { root, size: new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3()) };
}

/** Port of _refs/chill/background/src/world/dispose.js: release each GPU allocation once. */
export function disposeObjectResources(root: THREE.Object3D): void {
  const resources = new Set<{ dispose: () => void }>();
  root.traverse((object) => {
    const o = object as THREE.Mesh & { shadow?: { dispose: () => void } };
    if (o.geometry) resources.add(o.geometry);
    if (o.shadow) resources.add(o.shadow);
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m || resources.has(m)) continue;
      resources.add(m);
      for (const v of Object.values(m)) if ((v as THREE.Texture)?.isTexture) resources.add(v as THREE.Texture);
    }
  });
  resources.forEach((r) => r.dispose());
}
