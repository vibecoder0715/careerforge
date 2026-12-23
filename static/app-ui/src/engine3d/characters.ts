import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { ModelCache } from './assets';

// Rigged character instances, adapted from CareerSim scene/characterModels.ts: exact authored clip
// names, humanoid bone lookup across Mixamo/VRM/Rigify, cross-fades, procedural nod/cross-arms
// gestures, and soft ground contact shadows.

export type ClipName = 'idle' | 'walk' | 'talk' | 'sit';
const AUTHORED: Record<ClipName, string[]> = { idle: ['Idle_Stand', 'Idle', 'Standing Idle'], walk: ['Walk', 'Walking'], talk: ['Talk_Gesture'], sit: ['Idle_Sit'] };
const BONES: Record<string, string[]> = {
  head: ['head', 'jbipchead'],
  neck: ['neck', 'jbipcneck'],
  leftUpperArm: ['leftarm', 'leftupperarm', 'upperarml', 'jbiplupperarm'],
  rightUpperArm: ['rightarm', 'rightupperarm', 'upperarmr', 'jbiprupperarm'],
  leftLowerArm: ['leftforearm', 'leftlowerarm', 'forearml', 'jbipllowerarm'],
  rightLowerArm: ['rightforearm', 'rightlowerarm', 'forearmr', 'jbiprlowerarm'],
};
const norm = (n: string) => n.toLowerCase().replace(/^mixamorig\d*[:_]?/, '').replace(/[\s_.:-]/g, '');

export interface CharacterInstance {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions: Partial<Record<ClipName, THREE.AnimationAction>>;
  current: ClipName | null;
  bones: Partial<Record<keyof typeof BONES, THREE.Bone>>;
  gesture: { kind: 'nod' | 'cross_arms' | null; t: number };
  height: number;
}

export function makeContactShadow(): THREE.Mesh {
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.28, 28),
    new THREE.MeshBasicMaterial({ color: '#0f172a', transparent: true, opacity: 0.24, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.008;
  return shadow;
}

export async function loadCharacter(cache: ModelCache, file: string): Promise<CharacterInstance> {
  const parsed = await cache.load(file);
  const root = cloneSkinned(parsed.scene) as THREE.Group;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.frustumCulled = false;
    }
  });
  root.add(makeContactShadow());
  const mixer = new THREE.AnimationMixer(root);
  const actions: CharacterInstance['actions'] = {};
  for (const [name, choices] of Object.entries(AUTHORED) as [ClipName, string[]][]) {
    const clip = choices.map((c) => parsed.animations.find((a) => a.name === c && a.duration > 0)).find(Boolean);
    if (clip) actions[name] = mixer.clipAction(clip);
  }
  const bones: CharacterInstance['bones'] = {};
  root.traverse((o) => {
    if (!(o as THREE.Bone).isBone) return;
    const k = norm(o.name);
    for (const [bone, names] of Object.entries(BONES)) if (!bones[bone as keyof typeof BONES] && names.includes(k)) bones[bone as keyof typeof BONES] = o as THREE.Bone;
  });
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const height = box.isEmpty() ? 1.75 : box.max.y - box.min.y;
  const inst: CharacterInstance = { root, mixer, actions, current: null, bones, gesture: { kind: null, t: 0 }, height: height > 0.5 && height < 3 ? height : 1.75 };
  playClip(inst, 'idle');
  return inst;
}

export function playClip(model: CharacterInstance, wanted: ClipName): void {
  const name: ClipName = model.actions[wanted] ? wanted : 'idle';
  if (model.current === name) return;
  const next = model.actions[name];
  if (!next) return;
  const prev = model.current ? model.actions[model.current] : null;
  next.reset().setEffectiveWeight(1).setEffectiveTimeScale(1).play();
  if (prev) prev.crossFadeTo(next, 0.3, false);
  model.current = name;
}

export function startGesture(model: CharacterInstance, kind: 'nod' | 'cross_arms'): void {
  model.gesture = { kind, t: 0 };
}

const applied = new WeakMap<THREE.Bone, { x: number; y: number; z: number }>();
function offset(bone: THREE.Bone | undefined, x: number, y: number, z: number) {
  if (!bone) return;
  bone.rotation.x += x;
  bone.rotation.y += y;
  bone.rotation.z += z;
  applied.set(bone, { x, y, z });
}

/** Advance the mixer, then layer procedural gestures on top of the authored pose. */
export function updateCharacter(model: CharacterInstance, dt: number): void {
  // Undo last frame's procedural offsets first: bones the clip does not drive would accumulate.
  for (const bone of Object.values(model.bones)) {
    const prev = bone && applied.get(bone);
    if (bone && prev) {
      bone.rotation.x -= prev.x;
      bone.rotation.y -= prev.y;
      bone.rotation.z -= prev.z;
      applied.delete(bone);
    }
  }
  model.mixer.update(dt);
  const g = model.gesture;
  if (!g.kind) return;
  g.t += dt;
  if (g.kind === 'nod') {
    offset(model.bones.head ?? model.bones.neck, Math.sin(Math.min(1, g.t / 1.2) * Math.PI * 3) * 0.22, 0, 0);
    if (g.t > 1.2) g.kind = null;
  } else if (g.kind === 'cross_arms') {
    const k = Math.min(1, g.t / 0.4) * (g.t > 3.6 ? Math.max(0, 1 - (g.t - 3.6) / 0.4) : 1);
    offset(model.bones.leftUpperArm, 0, 0, 0.9 * k);
    offset(model.bones.rightUpperArm, 0, 0, -0.9 * k);
    offset(model.bones.leftLowerArm, 0, 1.6 * k, 0);
    offset(model.bones.rightLowerArm, 0, -1.6 * k, 0);
    if (g.t > 4) g.kind = null;
  }
}

export function makeNameTag(text: string, sub: string, badgeColor = '#2563EB'): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(12, 16, 24, 0.90)';
  ctx.beginPath();
  ctx.roundRect(8, 18, 496, 92, 22);
  ctx.fill();
  ctx.strokeStyle = badgeColor;
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = badgeColor;
  ctx.beginPath();
  ctx.roundRect(22, 30, 12, 68, 6);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 34px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(text.slice(0, 24), 266, 61);
  ctx.fillStyle = '#e5e7eb';
  ctx.font = '600 23px Inter, sans-serif';
  ctx.fillText(sub.slice(0, 32), 266, 94);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sprite.scale.set(0.92, 0.23, 1);
  sprite.renderOrder = 10;
  return sprite;
}
