import * as THREE from 'three';
import type { WorldColorPalette } from '../types';
import { assetUrl, type RoomSpec } from './assets';

// Architectural PBR room builder and shell-coloring helpers (adapted from _refs/chill
// hospitalPolish.ts and officeBuilder.ts). Replaces flat plane walls and neon floor rectangles
// with textured plaster, skirting, wainscoting, crown molding, pilasters, structural beams,
// framed daylight windows, feature slats, and woven area rugs.

function loadTiled(loader: THREE.TextureLoader, rel: string, rx: number, ry: number, srgb: boolean, maxAniso: number): THREE.Texture {
  const tex = loader.load(assetUrl(rel));
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.anisotropy = Math.min(8, maxAniso);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildArchitecturalRoom(
  scene: THREE.Scene,
  room: RoomSpec,
  palette: WorldColorPalette,
  maxAniso: number,
): void {
  const p = room.procedural;
  if (!p) return;

  const texLoader = new THREE.TextureLoader();
  const group = new THREE.Group();
  group.name = 'procedural-architecture';

  const isMarble = p.floor.includes('marble_01');
  const floorPrefix = isMarble ? 'textures/marble_01' : 'textures/laminate_floor_03';
  const rx = p.floorRepeat[0] ?? 5;
  const ry = p.floorRepeat[1] ?? 4;

  const floorDiff = loadTiled(texLoader, `${floorPrefix}_diff.jpg`, rx, ry, true, maxAniso);
  const floorNor = loadTiled(texLoader, `${floorPrefix}_nor.png`, rx, ry, false, maxAniso);
  const floorRough = loadTiled(texLoader, `${floorPrefix}_rough.png`, rx, ry, false, maxAniso);

  const floorMat = new THREE.MeshStandardMaterial({
    map: floorDiff,
    normalMap: floorNor,
    normalScale: new THREE.Vector2(isMarble ? 0.28 : 0.36, isMarble ? 0.28 : 0.36),
    roughnessMap: floorRough,
    roughness: isMarble ? 0.52 : 0.66,
    metalness: 0.04,
    color: new THREE.Color(palette.floorTint || p.floorTint).lerp(new THREE.Color('#ffffff'), room.lighting === 'soc' ? 0.14 : 0.28),
  });

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(p.width, p.depth), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);

  const plasterNor = loadTiled(texLoader, 'textures/white_plaster_02_nor.png', 4, 2, false, maxAniso);
  const plasterRough = loadTiled(texLoader, 'textures/white_plaster_02_rough.png', 4, 2, false, maxAniso);

  const wallMat = new THREE.MeshStandardMaterial({
    color: palette.wallTint || p.wallColor,
    normalMap: plasterNor,
    normalScale: new THREE.Vector2(0.18, 0.18),
    roughnessMap: plasterRough,
    roughness: 0.86,
    metalness: 0.02,
  });

  const primaryCol = new THREE.Color(palette.primary);
  const secondaryCol = new THREE.Color(palette.secondary);
  const accentCol = new THREE.Color(palette.accent);

  const lowerWallMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(palette.wallTint || p.wallColor).lerp(secondaryCol, 0.22),
    normalMap: plasterNor,
    normalScale: new THREE.Vector2(0.16, 0.16),
    roughness: 0.72,
    metalness: 0.05,
  });
  const skirtMat = new THREE.MeshStandardMaterial({
    color: room.lighting === 'soc' ? '#0f172a' : primaryCol.clone().lerp(new THREE.Color('#1f2937'), 0.48),
    roughness: 0.48,
    metalness: 0.22,
  });
  const railMat = new THREE.MeshStandardMaterial({
    color: room.lighting === 'clinical' || room.lighting === 'lab' ? '#cbd5e1' : primaryCol.clone().lerp(new THREE.Color('#f8fafc'), 0.35),
    roughness: 0.35,
    metalness: room.lighting === 'clinical' || room.lighting === 'lab' ? 0.68 : 0.15,
  });
  const corniceMat = new THREE.MeshStandardMaterial({
    color: secondaryCol.clone().lerp(new THREE.Color('#e2e8f0'), room.lighting === 'soc' ? 0.15 : 0.55),
    roughness: 0.55,
    metalness: 0.08,
  });

  const walls: Array<{ x: number; z: number; ry: number; len: number; dx: number; dz: number; side: 'N' | 'S' | 'W' | 'E' }> = [
    { x: 0, z: -p.depth / 2, ry: 0, len: p.width, dx: 0, dz: 1, side: 'N' },
    { x: 0, z: p.depth / 2, ry: Math.PI, len: p.width, dx: 0, dz: -1, side: 'S' },
    { x: -p.width / 2, z: 0, ry: Math.PI / 2, len: p.depth, dx: 1, dz: 0, side: 'W' },
    { x: p.width / 2, z: 0, ry: -Math.PI / 2, len: p.depth, dx: -1, dz: 0, side: 'E' },
  ];

  for (const w of walls) {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(w.len, p.height), wallMat);
    plane.position.set(w.x, p.height / 2, w.z);
    plane.rotation.y = w.ry;
    plane.receiveShadow = true;
    group.add(plane);

    // Lower wainscoting band (0..1.05m)
    const dado = new THREE.Mesh(new THREE.BoxGeometry(w.len, 1.05, 0.018), lowerWallMat);
    dado.position.set(w.x + w.dx * 0.009, 0.525, w.z + w.dz * 0.009);
    dado.rotation.y = w.ry;
    dado.receiveShadow = true;
    group.add(dado);

    // Floor skirting / baseboard
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(w.len, 0.12, 0.032), skirtMat);
    skirt.position.set(w.x + w.dx * 0.016, 0.06, w.z + w.dz * 0.016);
    skirt.rotation.y = w.ry;
    group.add(skirt);

    // Chair rail / protective crash rail
    const rail = new THREE.Mesh(new THREE.BoxGeometry(w.len, 0.055, 0.038), railMat);
    rail.position.set(w.x + w.dx * 0.019, 1.06, w.z + w.dz * 0.019);
    rail.rotation.y = w.ry;
    group.add(rail);

    // Crown cornice
    const crown = new THREE.Mesh(new THREE.BoxGeometry(w.len, 0.10, 0.04), corniceMat);
    crown.position.set(w.x + w.dx * 0.02, p.height - 0.05, w.z + w.dz * 0.02);
    crown.rotation.y = w.ry;
    group.add(crown);
  }

  // Architectural corner pilasters
  const pilasterGeo = new THREE.BoxGeometry(0.16, p.height, 0.16);
  for (const cx of [-p.width / 2 + 0.06, p.width / 2 - 0.06]) {
    for (const cz of [-p.depth / 2 + 0.06, p.depth / 2 - 0.06]) {
      const col = new THREE.Mesh(pilasterGeo, corniceMat);
      col.position.set(cx, p.height / 2, cz);
      col.castShadow = true;
      col.receiveShadow = true;
      group.add(col);
    }
  }

  // Domain-specific architectural features
  if (room.lighting === 'clinical' || room.lighting === 'office') {
    // Warm vertical timber architectural slats on East wall
    const slatMat = new THREE.MeshStandardMaterial({
      map: isMarble ? undefined : floorDiff,
      color: '#c9a67c',
      roughness: 0.56,
      metalness: 0.04,
    });
    const slatCount = Math.min(18, Math.floor((p.depth - 2.0) / 0.22));
    const slatGeo = new THREE.BoxGeometry(0.03, p.height - 1.24, 0.055);
    const startZ = -((slatCount - 1) * 0.22) / 2;
    for (let i = 0; i < slatCount; i++) {
      const slat = new THREE.Mesh(slatGeo, slatMat);
      slat.position.set(p.width / 2 - 0.022, 1.09 + (p.height - 1.24) / 2, startZ + i * 0.22);
      slat.receiveShadow = true;
      group.add(slat);
    }
  }

  if (room.lighting === 'clinical') {
    // Clinical medical headwall gas/power rail along North wall
    const headwall = new THREE.Mesh(new THREE.BoxGeometry(p.width * 0.55, 0.18, 0.055), railMat);
    headwall.position.set(-p.width * 0.12, 1.38, -p.depth / 2 + 0.03);
    group.add(headwall);
  }

  if (room.lighting === 'lab' || room.lighting === 'office') {
    // Framed architectural daylight observation window on West wall
    const frameMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.35, metalness: 0.65 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#e0f2fe',
      emissive: palette.ambientTint ?? '#bae6fd',
      emissiveIntensity: 0.38,
      roughness: 0.1,
      metalness: 0.15,
    });
    const winW = Math.min(4.2, p.depth * 0.48);
    const winH = 1.28;
    const winY = 1.78;
    const wx = -p.width / 2 + 0.02;
    const pane = new THREE.Mesh(new THREE.BoxGeometry(0.02, winH, winW), glassMat);
    pane.position.set(wx, winY, 0);
    group.add(pane);
    for (const barY of [winY - winH / 2, winY + winH / 2]) {
      const hBar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, winW + 0.08), frameMat);
      hBar.position.set(wx + 0.015, barY, 0);
      group.add(hBar);
    }
    for (let i = -2; i <= 2; i++) {
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.045, winH + 0.04, 0.045), frameMat);
      mullion.position.set(wx + 0.015, winY, (i * winW) / 4);
      group.add(mullion);
    }
  }

  if (room.lighting === 'soc') {
    // Dark acoustic vertical baffles + architectural cyan/accent cove strips on West/North walls
    const baffleMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.85, metalness: 0.1 });
    const coveMat = new THREE.MeshStandardMaterial({ color: accentCol, emissive: primaryCol, emissiveIntensity: 1.1 });
    for (let x = -p.width / 2 + 0.8; x <= p.width / 2 - 0.8; x += 0.55) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.05, p.height - 1.25, 0.04), baffleMat);
      b.position.set(x, 1.09 + (p.height - 1.25) / 2, -p.depth / 2 + 0.025);
      group.add(b);
    }
    const cove = new THREE.Mesh(new THREE.BoxGeometry(p.width - 0.6, 0.028, 0.03), coveMat);
    cove.position.set(0, p.height - 0.13, -p.depth / 2 + 0.035);
    group.add(cove);
  }

  if (room.lighting === 'industrial') {
    // Structural steel ceiling I-beams & safety perimeter stripe on warehouse floor
    const beamMat = new THREE.MeshStandardMaterial({ color: '#1e3a8a', roughness: 0.45, metalness: 0.6 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: '#eab308', roughness: 0.6, metalness: 0.1 });
    for (let z = -p.depth / 2 + 2.4; z <= p.depth / 2 - 2.0; z += 3.6) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(p.width - 0.2, 0.24, 0.18), beamMat);
      beam.position.set(0, p.height - 0.14, z);
      beam.castShadow = true;
      group.add(beam);
    }
    // Safety bay lane border strips
    const laneW = p.width - 2.6;
    const laneD = p.depth - 2.6;
    for (const [sx, sz, sw, sd] of [
      [0, -laneD / 2, laneW, 0.07],
      [0, laneD / 2, laneW, 0.07],
      [-laneW / 2, 0, 0.07, laneD],
      [laneW / 2, 0, 0.07, laneD],
    ] as const) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(sw, 0.004, sd), stripeMat);
      stripe.position.set(sx, 0.003, sz);
      group.add(stripe);
    }
  }

  // Ceiling slab + recessed framed LED troffers
  const ceilMat = new THREE.MeshStandardMaterial({
    color: room.lighting === 'soc' ? '#0b1120' : p.ceilingColor,
    roughness: 0.92,
    side: THREE.DoubleSide,
  });
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(p.width, p.depth), ceilMat);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = p.height;
  group.add(ceil);

  const frameBezelMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.35, metalness: 0.65 });
  const diffuserMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: room.lighting === 'soc' ? palette.primary : (palette.ambientTint ?? p.panelColor),
    emissiveIntensity: room.lighting === 'soc' ? 0.85 : 1.15,
  });
  const trofferFrameGeo = new THREE.BoxGeometry(1.24, 0.035, 0.64);
  const trofferDiffGeo = new THREE.BoxGeometry(1.14, 0.02, 0.54);
  let lightCount = 0;
  for (let x = -p.width / 2 + 2.2; x < p.width / 2 - 1.2; x += 3.3) {
    for (let z = -p.depth / 2 + 2.0; z < p.depth / 2 - 1.2; z += 3.0) {
      const bezel = new THREE.Mesh(trofferFrameGeo, frameBezelMat);
      bezel.position.set(x, p.height - 0.018, z);
      group.add(bezel);
      const diff = new THREE.Mesh(trofferDiffGeo, diffuserMat);
      diff.position.set(x, p.height - 0.028, z);
      group.add(diff);
      if (lightCount < 4) {
        const pl = new THREE.PointLight(room.lighting === 'soc' ? '#cbd5e1' : '#f8fafc', room.lighting === 'soc' ? 0.65 : 0.85, 8.5, 1.6);
        pl.position.set(x, p.height - 0.32, z);
        group.add(pl);
        lightCount++;
      }
    }
  }

  scene.add(group);
}

/**
 * Woven architectural area rug under the main workstation, replacing the flat neon rectangle.
 */
export function buildWorkstationRug(
  scene: THREE.Scene,
  spawn: number[],
  palette: WorldColorPalette,
  elevated: boolean,
  maxAniso: number,
): void {
  const texLoader = new THREE.TextureLoader();
  const rugDiff = loadTiled(texLoader, 'textures/rough_linen_diff.jpg', 3.5, 2.5, true, maxAniso);
  const rugNor = loadTiled(texLoader, 'textures/rough_linen_nor.png', 3.5, 2.5, false, maxAniso);
  const rugRough = loadTiled(texLoader, 'textures/rough_linen_rough.png', 3.5, 2.5, false, maxAniso);

  const rugY = elevated ? 0.044 : 0.008;
  const rugW = 2.75;
  const rugD = 1.95;

  const rugGroup = new THREE.Group();
  rugGroup.name = 'workstation-area-rug';
  rugGroup.position.set(spawn[0] ?? 0, rugY, (spawn[1] ?? 0) - 0.42);

  // Subtle woven center field tinted cleanly toward secondary/wall palette
  const bodyTint = new THREE.Color(palette.wallTint).lerp(new THREE.Color(palette.secondary), 0.36);
  const rugMat = new THREE.MeshStandardMaterial({
    map: rugDiff,
    normalMap: rugNor,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: rugRough,
    roughness: 0.92,
    metalness: 0.02,
    color: bodyTint,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(rugW, 0.008, rugD), rugMat);
  body.position.y = 0.004;
  body.receiveShadow = true;
  rugGroup.add(body);

  // Harmonized architectural woven border trim
  const trimColor = new THREE.Color(palette.primary).lerp(new THREE.Color('#334155'), 0.28);
  const trimMat = new THREE.MeshStandardMaterial({
    normalMap: rugNor,
    normalScale: new THREE.Vector2(0.3, 0.3),
    roughness: 0.78,
    metalness: 0.05,
    color: trimColor,
  });
  const bw = 0.065;
  const strips: ReadonlyArray<[number, number, number, number]> = [
    [0, -rugD / 2, rugW + bw, bw],
    [0, rugD / 2, rugW + bw, bw],
    [-rugW / 2, 0, bw, rugD - bw],
    [rugW / 2, 0, bw, rugD - bw],
  ];
  for (const [bx, bz, sw, sd] of strips) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(sw, 0.011, sd), trimMat);
    strip.position.set(bx, 0.0055, bz);
    strip.receiveShadow = true;
    rugGroup.add(strip);
  }

  scene.add(rugGroup);
}

/**
 * Harmoniously tints light plaster walls and carpet floors of prebuilt GLB shells while leaving
 * natural wood grain, metal mullions, dark leather, and glass untouched.
 */
export function applyShellColoring(shellRoot: THREE.Object3D, palette: WorldColorPalette): void {
  const wallTarget = new THREE.Color(palette.wallTint);
  const floorTarget = new THREE.Color(palette.floorTint);
  const cloned = new Map<THREE.Material, THREE.Material>();
  const hsl = { h: 0, s: 0, l: 0 };

  shellRoot.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const origMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const nextMats = origMats.map((rawMat) => {
      if (!rawMat || !(rawMat as THREE.MeshStandardMaterial).color || rawMat.transparent) return rawMat;
      const hit = cloned.get(rawMat);
      if (hit) return hit;
      const std = rawMat as THREE.MeshStandardMaterial;
      std.color.getHSL(hsl);
      // Skip dark/metal frames (l < 0.50) and richly saturated wood/decor (s > 0.28)
      if (hsl.l < 0.50 || hsl.s > 0.28) return rawMat;
      const copy = std.clone();
      const isFloor = /floor|ground|carpet|tile/i.test(mesh.name);
      copy.color.lerp(isFloor ? floorTarget : wallTarget, isFloor ? 0.28 : 0.36);
      copy.roughness = Math.max(copy.roughness ?? 0.6, isFloor ? 0.68 : 0.84);
      cloned.set(rawMat, copy);
      return copy;
    });
    mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0]!;
  });
  shellRoot.getObjectByName('Ceiling')?.traverse((c) => (c.castShadow = false));
}
