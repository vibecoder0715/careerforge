import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { paletteForDomain } from '@shared/colorPalette';
import type { Mood, SimulationCartridge } from '../types';
import { CATALOG, ModelCache, assetUrl, disposeObjectResources, fitObject, type FixtureSpec, type PropSpec, type RoomSpec, type Slot } from './assets';
import { loadCharacter, makeNameTag, playClip, startGesture, updateCharacter, type CharacterInstance } from './characters';
import { applyShellColoring, buildArchitecturalRoom, buildWorkstationRug } from './roomBuilder';
import { drawScreen, type ScreenContent } from './screenTexture';

// Cartridge-driven Three.js stage, adapted from CareerSim scene/OfficeViewport.tsx,
// officeModels.ts, workplace.ts and doctor/DoctorSurgeryViewport.tsx. Nothing here is role-specific:
// the room, props, screen mount and NPC anchors all come from cartridge.world + glb-catalog.json.

export interface NpcVisual { mood: Mood; speaking: boolean; action?: string; actionNonce?: number }
export interface StageStatus { state: 'loading' | 'streaming' | 'ready' | 'partial' | 'webgl_failed'; missing: string[] }
export interface StageProps {
  cartridge: SimulationCartridge;
  viewMode: 'first' | 'third';
  screen: ScreenContent;
  npcVisuals: Record<string, NpcVisual>;
  controlsLocked: boolean;
  onNpcClick: (npcId: string) => void;
  onWorkstation: () => void;
  onScreen: () => void;
  capture: number;
  onCapture: (png: string) => void;
  onProximity: (p: { npcId: string | null; workstation: boolean }) => void;
  onStatus: (s: StageStatus) => void;
}

interface Box { minX: number; maxX: number; minZ: number; maxZ: number }
const MOOD_COLOR: Record<Mood, number> = { neutral: 0x94a3b8, supportive: 0x22c55e, urgent: 0xef4444, skeptical: 0xf59e0b };
const WORKSTATION_PROPS = new Set(['desk_laptop', 'dual_monitor_desk', 'nurse_workstation_pc', 'pos_register_terminal', 'oscilloscope_prop']);
const PERSON_R = 0.3;

const LIGHTING: Record<RoomSpec['lighting'], { hemi: [string, string, number]; sun: [string, number]; bg: string; exposure: number; env: number }> = {
  office: { hemi: ['#fff8ec', '#94a3b8', 1.35], sun: ['#fff3de', 2.2], bg: '#dce7e3', exposure: 1.04, env: 0.5 },
  clinical: { hemi: ['#f4fbff', '#475569', 1.15], sun: ['#f8fcff', 1.35], bg: '#dbe6ee', exposure: 1.0, env: 0.68 },
  lab: { hemi: ['#f5fbff', '#52606d', 1.25], sun: ['#ffffff', 1.55], bg: '#d7e2ea', exposure: 1.02, env: 0.62 },
  soc: { hemi: ['#a5c9ff', '#1b2030', 0.85], sun: ['#93c5fd', 0.85], bg: '#0b1120', exposure: 1.08, env: 0.42 },
  industrial: { hemi: ['#fff7e6', '#52525b', 1.25], sun: ['#fff3d6', 1.85], bg: '#cbd5e1', exposure: 1.02, env: 0.48 },
};

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    const r = ext ? String(gl!.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    // Release the probe context: browsers cap live WebGL contexts (~16) and replays add up.
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return /swiftshader|llvmpipe|software/i.test(r);
  } catch {
    return false;
  }
}

export function ThreeOfficeStage(props: StageProps) {
  const mount = useRef<HTMLDivElement>(null);
  const live = useRef(props);
  live.current = props;
  const screenRef = useRef<{ canvas: HTMLCanvasElement; tex: THREE.CanvasTexture } | null>(null);
  const npcRef = useRef(new Map<string, { inst: CharacterInstance; ring: THREE.Mesh; lastNonce?: number }>());
  const [webglFailed, setWebglFailed] = useState(false);

  // Mirror the live OS / presenter content onto the 3D screen prop.
  useEffect(() => {
    const s = screenRef.current;
    if (!s) return;
    drawScreen(s.canvas, props.screen);
    s.tex.needsUpdate = true;
  }, [props.screen]);

  // NPC mood rings and INOB action tags.
  useEffect(() => {
    for (const [id, v] of Object.entries(props.npcVisuals)) {
      const n = npcRef.current.get(id);
      if (!n) continue;
      (n.ring.material as THREE.MeshBasicMaterial).color.setHex(MOOD_COLOR[v.mood] ?? MOOD_COLOR.neutral);
      if (v.actionNonce !== undefined && v.actionNonce !== n.lastNonce) {
        n.lastNonce = v.actionNonce;
        if (v.action === 'nod' || v.action === 'cross_arms') startGesture(n.inst, v.action);
      }
    }
  }, [props.npcVisuals]);

  useEffect(() => {
    setWebglFailed(false);
    const container = mount.current;
    if (!container) return;
    const cartridge = props.cartridge;
    const room = CATALOG.rooms[cartridge.world.roomGlbId];
    if (!room) {
      live.current.onStatus({ state: 'partial', missing: [cartridge.world.roomGlbId] });
      return;
    }
    const softGl = detectSoftwareGl();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: !softGl, powerPreference: 'high-performance' });
    } catch {
      setWebglFailed(true);
      live.current.onStatus({ state: 'webgl_failed', missing: [] });
      return;
    }
    let disposed = false;
    const preset = LIGHTING[room.lighting] ?? LIGHTING.office;
    const palette = cartridge.world.colorPalette ?? paletteForDomain(cartridge.domainPack, cartridge.id);
    const screenPalette = { primary: palette.primary, secondary: palette.secondary, accent: palette.accent };
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = preset.exposure;
    renderer.setPixelRatio(softGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !softGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 600);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    renderer.domElement.setAttribute('aria-label', `3D workplace: ${room.label}`);
    renderer.domElement.tabIndex = 0;

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    let envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = preset.env;
    if (room.lighting === 'clinical' || room.lighting === 'lab') {
      new RGBELoader().load(
        assetUrl('textures/hospital_room_2.hdr'),
        (hdr) => {
          if (disposed) {
            hdr.dispose();
            return;
          }
          const hdrPmrem = new THREE.PMREMGenerator(renderer);
          hdrPmrem.compileEquirectangularShader();
          const nextEnv = hdrPmrem.fromEquirectangular(hdr);
          hdr.dispose();
          hdrPmrem.dispose();
          envRT.dispose();
          envRT = nextEnv;
          scene.environment = envRT.texture;
        },
        undefined,
        () => {},
      );
    }
    pmrem.dispose();
    const camera = new THREE.PerspectiveCamera(55, (container.clientWidth || 800) / (container.clientHeight || 600), 0.05, 160);
    const cache = new ModelCache();
    const colliders: Box[] = [];
    const interactables: THREE.Object3D[] = [];
    const shell = room.shell ? CATALOG.shells[room.shell] : undefined;
    const bounds = shell ? shell.bounds : { minX: -room.procedural!.width / 2 + 0.25, maxX: room.procedural!.width / 2 - 0.25, minZ: -room.procedural!.depth / 2 + 0.25, maxZ: room.procedural!.depth / 2 - 0.25 };
    const tintBg =
      room.lighting === 'soc'
        ? new THREE.Color('#0b1120').lerp(new THREE.Color(palette.primary), 0.14)
        : new THREE.Color(shell?.background ?? preset.bg).lerp(new THREE.Color(palette.ambientTint ?? palette.wallTint), 0.55);
    scene.background = tintBg;
    scene.fog = new THREE.Fog(tintBg, shell ? 28 : 20, shell ? 78 : 44);

    // Lighting + subtle domain architectural wash lights.
    const hemiSky = new THREE.Color(preset.hemi[0]).lerp(new THREE.Color(palette.ambientTint ?? palette.wallTint), 0.3);
    scene.add(new THREE.HemisphereLight(hemiSky, preset.hemi[1], preset.hemi[2]));
    const sun = new THREE.DirectionalLight(preset.sun[0], preset.sun[1]);
    sun.position.set(-8, 14, -6);
    sun.castShadow = renderer.shadowMap.enabled;
    Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 16, bottom: -16, near: 1, far: 50 });
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.normalBias = 0.035;
    scene.add(sun);

    const accentL1 = new THREE.PointLight(palette.primary, room.lighting === 'soc' ? 1.35 : 0.72, 14, 1.5);
    accentL1.position.set(room.spawn[0] ?? 0, 2.75, (room.spawn[1] ?? 0) - 1.2);
    scene.add(accentL1);
    const accentL2 = new THREE.PointLight(palette.secondary, room.lighting === 'soc' ? 1.15 : 0.62, 14, 1.5);
    accentL2.position.set((bounds.minX + bounds.maxX) / 2, 2.8, (bounds.minZ + bounds.maxZ) / 2);
    scene.add(accentL2);

    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    // Room shell: authored GLB building or full PBR architectural interior.
    let shellReady: Promise<void> = Promise.resolve();
    if (shell) {
      shellReady = cache.instance(shell.file).then((m) => {
        if (disposed) return;
        applyShellColoring(m, palette);
        scene.add(m);
      }).catch(() => {});
      for (const w of shell.walls) {
        const alongX = w.from[1] === w.to[1];
        colliders.push(alongX ? { minX: Math.min(w.from[0]!, w.to[0]!), maxX: Math.max(w.from[0]!, w.to[0]!), minZ: w.from[1]! - w.thickness, maxZ: w.from[1]! + w.thickness } : { minX: w.from[0]! - w.thickness, maxX: w.from[0]! + w.thickness, minZ: Math.min(w.from[1]!, w.to[1]!), maxZ: Math.max(w.from[1]!, w.to[1]!) });
      }
    } else if (room.procedural) {
      buildArchitecturalRoom(scene, room, palette, maxAniso);
    }

    // Woven architectural area rug under the main workstation zone.
    buildWorkstationRug(scene, room.spawn, palette, !!shell, maxAniso);

    const isFree = (x: number, z: number, r = PERSON_R) =>
      x > bounds.minX + r && x < bounds.maxX - r && z > bounds.minZ + r && z < bounds.maxZ - r && !colliders.some((b) => x > b.minX - r && x < b.maxX + r && z > b.minZ - r && z < b.maxZ + r);
    const nearestFree = (x: number, z: number) => {
      if (isFree(x, z)) return { x, z };
      for (let rad = 0.2; rad < 4; rad += 0.2) for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
        const nx = x + Math.cos(a) * rad;
        const nz = z + Math.sin(a) * rad;
        if (isFree(nx, nz)) return { x: nx, z: nz };
      }
      return { x, z };
    };
    const addCollider = (obj: THREE.Object3D, shrink = 0.88) => {
      obj.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(obj);
      if (b.isEmpty() || b.max.y < 0.25) return;
      const cx = (b.min.x + b.max.x) / 2;
      const cz = (b.min.z + b.max.z) / 2;
      const hx = ((b.max.x - b.min.x) / 2) * shrink;
      const hz = ((b.max.z - b.min.z) / 2) * shrink;
      if (hx * hz > 60) return; // never treat a whole building as one obstacle
      colliders.push({ minX: cx - hx, maxX: cx + hx, minZ: cz - hz, maxZ: cz + hz });
    };

    const placeFixture = async (f: FixtureSpec) => {
      try {
        const model = await cache.instance(f.file);
        if (disposed) return null;
        const { root } = fitObject(model, f.fit, f.rotationY ?? 0, f.scale ?? 1);
        root.position.set(f.position[0] ?? 0, f.position[1] ?? 0, f.position[2] ?? 0);
        scene.add(root);
        if (f.collide !== false && (f.position[1] ?? 0) < 0.3) addCollider(root);
        if (/player-workstation|hi3d-2026-12-05\.glb$|architectural-desk\.glb$/.test(f.file)) {
          root.userData.kind = 'workstation';
          interactables.push(root);
        }
        return root;
      } catch {
        return null;
      }
    };

    const fixtures = [...(shell?.fixtures ?? []), ...(room.fixtures ?? [])];
    const fixtureRoots: THREE.Object3D[] = [];
    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    // Prefer an actual desk/table surface height (0.42..1.14m), avoiding monitor tops above 1.15m.
    const surfaceAt = (x: number, z: number) => {
      ray.set(new THREE.Vector3(x, 1.45, z), down);
      const hits = ray.intersectObjects(fixtureRoots, true).filter((h) => h.point.y >= 0.42 && h.point.y <= 1.14);
      if (!hits.length) return 0.76;
      const deskHit = hits.find((h) => h.point.y <= 0.96);
      return (deskHit ?? hits[0]!).point.y;
    };

    // A world-space marker stays attached to the active display through camera changes.
    const markerCanvas = document.createElement('canvas');
    markerCanvas.width = 512;
    markerCanvas.height = 144;
    const markerTexture = new THREE.CanvasTexture(markerCanvas);
    markerTexture.colorSpace = THREE.SRGBColorSpace;
    const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: markerTexture, depthWrite: false, toneMapped: false }));
    marker.scale.set(1.12, 0.315, 1);
    marker.userData.kind = 'screen';
    marker.visible = false;
    scene.add(marker);
    interactables.push(marker);
    let taskDisplay: THREE.Object3D | undefined;
    let markerY = 0;
    let markerText = '';
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const makeScreen = (isLive: boolean) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 576;
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(8, maxAniso);
      drawScreen(canvas, isLive ? live.current.screen : { kind: 'idle', label: 'CareerForge', palette: screenPalette });
      tex.needsUpdate = true;
      if (isLive) screenRef.current = { canvas, tex };
      return new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: isLive ? 0.55 : 0.2, roughness: 0.35, metalness: 0 });
    };

    const placeProps = async () => {
      const queues: Record<string, Slot[]> = { wall: [...(room.slots.wall ?? [])], table: [...(room.slots.table ?? [])], floor: [...(room.slots.floor ?? [])] };
      let extra = 0;
      // Slots are assigned synchronously in cartridge order, then every model loads in parallel.
      const jobs: Array<{ propId: string; spec: PropSpec; slot: Slot }> = [];
      for (const propId of cartridge.world.activePropIds) {
        const spec: PropSpec | undefined = CATALOG.props[propId] ?? (propId.startsWith('gen_') ? { label: 'Generated asset', file: propId, placement: 'floor', fit: { max: 1.4 } } : undefined);
        if (!spec) continue;
        jobs.push({ propId, spec, slot: queues[spec.placement]?.shift() ?? { position: [room.spawn[0]! + 1.2 + extra++ * 0.8, 0, room.spawn[1]! - 1.4], rotationY: 0 } });
      }
      await Promise.all(jobs.map(async ({ propId, spec, slot }) => {
        try {
          const model = await cache.instance(spec.file);
          if (disposed) return;
          // Wall displays keep their authored origin (screen centre); everything else is fitted and grounded.
          const { root, size } = fitObject(model, spec.fit ?? (spec.placement === 'wall' ? undefined : { scale: 1 }), 0, 1);
          const layout = cartridge.world.propLayout?.find((p) => p.id === propId);
          root.scale.multiplyScalar((spec.scale ?? 1) * (layout?.scale ?? 1));
          const [x, yRaw, z] = [slot.position[0] ?? 0, slot.position[1] ?? 0, slot.position[2] ?? 0];
          const y = spec.placement === 'table' ? surfaceAt(x, z) + 0.002 : spec.placement === 'wall' ? yRaw + (spec.wallOffsetY ?? 0) : 0;
          if (layout) root.position.set(...layout.position);
          else root.position.set(x, y, z);
          root.rotation.y = layout?.rotationY ?? slot.rotationY ?? 0;
          root.userData.propId = propId;
          scene.add(root);
          if (spec.placement === 'floor') addCollider(root, 0.8);
          if (WORKSTATION_PROPS.has(propId)) {
            root.userData.kind = 'workstation';
            interactables.push(root);
          }
          if (spec.screen) {
            const isLive = propId === cartridge.world.screenMountPropId;
            const sc = spec.screen;
            let w = sc.width ?? 0.8;
            let h = sc.height ?? 0.45;
            const pos = new THREE.Vector3(...((sc.offset ?? [0, 0, 0]) as [number, number, number]));
            if (sc.fromBounds) {
              w = size.x * (sc.widthPct ?? 0.9);
              h = size.y * (sc.heightPct ?? 0.5);
              pos.set(0, size.y * (sc.centerYPct ?? 0.7), size.z / 2 + 0.006);
            } else if (sc.laptopLid) {
              pos.set(...((sc.offset ?? [0, 0.17, -0.11]) as [number, number, number]));
            }
            const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), makeScreen(isLive));
            plane.position.copy(pos);
            if (sc.laptopLid) plane.rotation.x = -0.22;
            plane.userData.kind = isLive ? 'screen' : 'workstation';
            root.add(plane);
            if (isLive) {
              taskDisplay = plane;
              plane.localToWorld(marker.position.set(0, h / 2, 0.06));
              markerY = marker.position.y + 0.24;
            }
            interactables.push(plane);
          }
        } catch {
          // missing prop is reported through cache.failures
        }
      }));
    };

    // Characters + player.
    const npcs = npcRef.current;
    npcs.clear();
    let player: CharacterInstance | null = null;
    const spawn = nearestFree(room.spawn[0] ?? 0, room.spawn[1] ?? 0);
    const playerPos = new THREE.Vector3(spawn.x, 0, spawn.z);
    let yaw = room.spawnYaw ?? 0;
    let pitch = -0.08;

    const placeCharacters = async () => {
      const placeNpc = async (npc: SimulationCartridge['inobCharacters'][number]) => {
        const spec = CATALOG.characters[npc.glbModelId];
        const file = spec?.file ?? (npc.glbModelId.startsWith('gen_') ? npc.glbModelId : 'characters/manager.glb');
        try {
          const inst = await loadCharacter(cache, file);
          if (disposed) return;
          const a = room.anchors[npc.anchorId]?.position ?? [room.spawn[0]! + 1, room.spawn[1]! - 2];
          const spot = nearestFree(a[0] ?? 0, a[1] ?? 0);
          inst.root.position.set(spot.x, 0, spot.z);
          inst.root.rotation.y = Math.atan2(playerPos.x - spot.x, playerPos.z - spot.z);
          const proxy = new THREE.Mesh(new THREE.BoxGeometry(0.7, inst.height, 0.7), new THREE.MeshBasicMaterial({ visible: false }));
          proxy.position.y = inst.height / 2;
          proxy.userData = { kind: 'npc', npcId: npc.id };
          inst.root.add(proxy);
          interactables.push(proxy);
          const [alias, ...roleParts] = npc.aliasName.split(/\s+[—-]\s+/);
          const badgeColor = npc.badgeColor ?? palette.accent;
          const tag = makeNameTag(alias ?? npc.aliasName, roleParts.join(' ') || npc.role, badgeColor);
          tag.position.y = inst.height + 0.28;
          inst.root.add(tag);
          // Sleek, low-profile architectural floor halo & mood indicator ring.
          const visual = live.current.npcVisuals[npc.id];
          const identityRing = new THREE.Mesh(new THREE.RingGeometry(0.27, 0.31, 44), new THREE.MeshBasicMaterial({ color: badgeColor, transparent: true, opacity: 0.72, side: THREE.DoubleSide }));
          identityRing.rotation.x = -Math.PI / 2;
          identityRing.position.y = 0.015;
          inst.root.add(identityRing);
          const ring = new THREE.Mesh(new THREE.RingGeometry(0.33, 0.37, 44), new THREE.MeshBasicMaterial({ color: MOOD_COLOR[visual?.mood ?? npc.initialMood] ?? MOOD_COLOR.neutral, transparent: true, opacity: 0.65, side: THREE.DoubleSide }));
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = 0.013;
          inst.root.add(ring);
          scene.add(inst.root);
          colliders.push({ minX: spot.x - 0.25, maxX: spot.x + 0.25, minZ: spot.z - 0.25, maxZ: spot.z + 0.25 });
          npcs.set(npc.id, { inst, ring, lastNonce: visual?.actionNonce });
        } catch {
          // reported via cache.failures
        }
      };
      const placePlayer = async () => {
        try {
          const p = await loadCharacter(cache, CATALOG.playerAvatar);
          if (disposed) return;
          p.root.position.copy(playerPos);
          scene.add(p.root);
          player = p;
        } catch {
          player = null;
        }
      };
      await Promise.all([...cartridge.inobCharacters.map(placeNpc), placePlayer()]);
    };

    (async () => {
      const [roots] = await Promise.all([Promise.all(fixtures.map(placeFixture)), shellReady]);
      for (const r of roots) if (r) fixtureRoots.push(r);
      // The room is walkable now; props and people stream in behind a small indicator.
      if (!disposed) live.current.onStatus({ state: 'streaming', missing: [] });
      // Props first: floor props add colliders that NPC placement (nearestFree) must avoid.
      await placeProps();
      await placeCharacters();
      if (disposed) return;
      renderer.shadowMap.needsUpdate = true;
      live.current.onStatus({ state: cache.failures.length ? 'partial' : 'ready', missing: [...new Set(cache.failures)] });
    })();

    // Input: WASD / arrows, Shift to run, Q/E turn, drag to look, click to interact.
    const keys = new Set<string>();
    let dragging = false;
    let moved = false;
    let lastX = 0;
    let lastY = 0;
    const pointer = new THREE.Vector2();
    const pick = (cx: number, cy: number) => {
      const r = renderer.domElement.getBoundingClientRect();
      pointer.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObjects(interactables, true).find((h) => h.object !== marker || marker.visible);
      let o: THREE.Object3D | null = hit?.object ?? null;
      while (o && !o.userData.kind) o = o.parent;
      return o && hit && hit.distance < 6 ? o : null;
    };
    const onDown = (e: PointerEvent) => {
      if (live.current.controlsLocked) return;
      dragging = true;
      moved = false;
      lastX = e.clientX;
      lastY = e.clientY;
      renderer.domElement.focus();
    };
    const onMove = (e: PointerEvent) => {
      if (live.current.controlsLocked) return;
      if (dragging) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
        yaw -= dx * 0.0045;
        pitch = THREE.MathUtils.clamp(pitch - dy * 0.004, -1.0, 0.7);
        lastX = e.clientX;
        lastY = e.clientY;
        return;
      }
      if (e.target !== renderer.domElement) return;
      renderer.domElement.style.cursor = pick(e.clientX, e.clientY) ? 'pointer' : 'grab';
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (moved || live.current.controlsLocked) return;
      const o = pick(e.clientX, e.clientY);
      if (!o) return;
      if (o.userData.kind === 'npc') live.current.onNpcClick(o.userData.npcId);
      else if (o.userData.kind === 'screen') live.current.onScreen();
      else if (o.userData.kind === 'workstation') live.current.onWorkstation();
    };
    const typing = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t as HTMLElement | null)?.isContentEditable;
    const onKeyDown = (e: KeyboardEvent) => {
      if (live.current.controlsLocked || typing(e.target)) return;
      keys.add(e.code);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      // Space must still activate focused buttons; only block page scroll from the canvas or body.
      else if (e.code === 'Space' && (e.target === renderer.domElement || e.target === document.body)) e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => keys.delete(e.code);
    const onBlur = () => keys.clear();
    renderer.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    const onLost = (e: Event) => {
      e.preventDefault();
      setWebglFailed(true);
      live.current.onStatus({ state: 'webgl_failed', missing: [] });
    };
    renderer.domElement.addEventListener('webglcontextlost', onLost);
    const ro = new ResizeObserver(() => {
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 600;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    const vel = new THREE.Vector2();
    const camTarget = new THREE.Vector3();
    const lookTarget = new THREE.Vector3();
    const look = new THREE.Vector3();
    let last = performance.now();
    let lastProx = 0;
    let prox = { npcId: null as string | null, workstation: false };
    let raf = 0;
    camera.position.set(playerPos.x, 1.6, playerPos.z);

    let captured = live.current.capture;
    const tick = () => {
      if (disposed) return;
      raf = requestAnimationFrame(tick);
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const content = live.current.screen;
      marker.visible = !!taskDisplay && content.kind === 'task';
      if (marker.visible && content.kind === 'task') {
        marker.position.y = markerY + (reduceMotion ? 0 : Math.sin(now * 0.002) * 0.035);
        const label = (content.done + 1) + '  ·  ' + content.station.toUpperCase();
        if (label !== markerText) {
          markerText = label;
          const ctx = markerCanvas.getContext('2d')!;
          ctx.clearRect(0, 0, 512, 144);
          ctx.fillStyle = '#091526';
          ctx.beginPath();
          ctx.roundRect(5, 5, 502, 106, 50);
          ctx.fill();
          ctx.strokeStyle = palette.accent;
          ctx.lineWidth = 8;
          ctx.stroke();
          ctx.fillStyle = palette.accent;
          ctx.beginPath();
          ctx.moveTo(225, 110); ctx.lineTo(287, 110); ctx.lineTo(256, 144); ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.font = 'bold 54px Inter, sans-serif';
          ctx.fillText(label, 256, 77, 424);
          markerTexture.needsUpdate = true;
        }
      }
      const locked = live.current.controlsLocked;
      if (locked) keys.clear();
      if (keys.has('KeyQ')) yaw += dt * 1.9;
      if (keys.has('KeyE')) yaw -= dt * 1.9;
      let f = 0;
      let s = 0;
      if (keys.has('KeyW') || keys.has('ArrowUp')) f += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) f -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) s += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) s -= 1;
      const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.4 : 1.4;
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      const rx = Math.cos(yaw);
      const rz = -Math.sin(yaw);
      const len = Math.hypot(f, s) || 1;
      const ease = 1 - Math.exp(-10 * dt);
      vel.x = THREE.MathUtils.lerp(vel.x, ((fx * f + rx * s) / len) * speed * (f || s ? 1 : 0), ease);
      vel.y = THREE.MathUtils.lerp(vel.y, ((fz * f + rz * s) / len) * speed * (f || s ? 1 : 0), ease);
      // Props and NPCs add colliders after spawn and can enclose the player: step out instead of freezing.
      if (!isFree(playerPos.x, playerPos.z)) {
        const free = nearestFree(playerPos.x, playerPos.z);
        playerPos.set(free.x, 0, free.z);
      }
      const before = playerPos.clone();
      const steps = Math.max(1, Math.ceil(vel.length() * dt / 0.1));
      for (let i = 0; i < steps; i++) {
        const nx = playerPos.x + (vel.x * dt) / steps;
        const nz = playerPos.z + (vel.y * dt) / steps;
        if (isFree(nx, nz)) playerPos.set(nx, 0, nz);
        else if (isFree(nx, playerPos.z)) playerPos.x = nx;
        else if (isFree(playerPos.x, nz)) playerPos.z = nz;
      }
      const moving = before.distanceTo(playerPos) / Math.max(dt, 1e-3) > 0.05;
      const third = live.current.viewMode === 'third';
      if (player) {
        player.root.visible = third;
        player.root.position.copy(playerPos);
        if (moving) player.root.rotation.y = Math.atan2(vel.x, vel.y);
        playClip(player, moving ? 'walk' : 'idle');
        updateCharacter(player, dt);
      }
      if (third) {
        camTarget.set(THREE.MathUtils.clamp(playerPos.x - fx * 2.4, bounds.minX + 0.2, bounds.maxX - 0.2), 2.05, THREE.MathUtils.clamp(playerPos.z - fz * 2.4, bounds.minZ + 0.2, bounds.maxZ - 0.2));
        lookTarget.set(playerPos.x + fx * 2.4, 1.35 + pitch * 1.4, playerPos.z + fz * 2.4);
      } else {
        camTarget.set(playerPos.x, 1.6, playerPos.z);
        lookTarget.set(playerPos.x + fx * 3.5, 1.55 + pitch * 2.0, playerPos.z + fz * 3.5);
      }
      const damp = 1 - Math.exp(-9 * dt);
      camera.position.lerp(camTarget, damp);
      look.lerp(lookTarget, damp);
      camera.lookAt(look);

      // NPCs: face the player when close or speaking; talk clip while speaking.
      let nearest: string | null = null;
      let nearestD = 2.8;
      for (const [id, n] of npcs) {
        const v = live.current.npcVisuals[id];
        const d = Math.hypot(n.inst.root.position.x - playerPos.x, n.inst.root.position.z - playerPos.z);
        if (d < nearestD) {
          nearestD = d;
          nearest = id;
        }
        if (d < 4 || v?.speaking) {
          const target = Math.atan2(playerPos.x - n.inst.root.position.x, playerPos.z - n.inst.root.position.z);
          const delta = Math.atan2(Math.sin(target - n.inst.root.rotation.y), Math.cos(target - n.inst.root.rotation.y));
          n.inst.root.rotation.y += delta * Math.min(1, dt * 4);
        }
        playClip(n.inst, v?.speaking || v?.action === 'wave' ? 'talk' : 'idle');
        updateCharacter(n.inst, dt);
      }
      if (now - lastProx > 200) {
        lastProx = now;
        let ws = false;
        for (const o of interactables) {
          if (o.userData.kind !== 'workstation' && o.userData.kind !== 'screen') continue;
          const p = o.getWorldPosition(new THREE.Vector3());
          if (Math.hypot(p.x - playerPos.x, p.z - playerPos.z) < 2.2) ws = true;
        }
        if (nearest !== prox.npcId || ws !== prox.workstation) {
          prox = { npcId: nearest, workstation: ws };
          live.current.onProximity(prox);
        }
      }
      renderer.render(scene, camera);
      if (captured !== live.current.capture) {
        captured = live.current.capture;
        try { live.current.onCapture(renderer.domElement.toDataURL('image/png')); }
        catch { live.current.onCapture(''); }
      }
    };
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      cache.disposed = true;
      disposeObjectResources(scene);
      screenRef.current = null;
      npcs.clear();
      envRT.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [props.cartridge.id]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="stage-canvas">
      <div className="stage-webgl-host" ref={mount} />
      {webglFailed && (
        <div className="stage-webgl-fallback">
          <p>The 3D office cannot run on this device. You can still use every workplace tool.</p>
          <div className="inline">
            <button className="btn-clay" onClick={props.onWorkstation}>Open workstation</button>
            {props.cartridge.osProfile.presentationDeck.enabled && <button className="btn-outlined" onClick={props.onScreen}>Open presenter</button>}
            {props.cartridge.inobCharacters.map((n) => (
              <button key={n.id} className="btn-outlined" onClick={() => props.onNpcClick(n.id)}>Talk to {n.aliasName.split(/\s+[—-]\s+/)[0]}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
