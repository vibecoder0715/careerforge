// Generates 18 bespoke, multi-part, Y-up, Y=0-grounded glTF 2.0 (.glb) prop models in
// static/app-ui/public/models/custom/ to replace standIn models across all 11 templates.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

globalThis.self = globalThis;
globalThis.FileReader = class FileReader {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = buf;
      this.onloadend?.({ target: this });
      this.onload?.({ target: this });
    });
  }
  readAsDataURL(blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buf).toString('base64')}`;
      this.onloadend?.({ target: this });
      this.onload?.({ target: this });
    });
  }
};

const THREE = await import('../static/app-ui/node_modules/three/build/three.module.js');
const { GLTFExporter } = await import('../static/app-ui/node_modules/three/examples/jsm/exporters/GLTFExporter.js');
const { GLTFLoader } = await import('../static/app-ui/node_modules/three/examples/jsm/loaders/GLTFLoader.js');

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, '../static/app-ui/public/models/custom');
fs.mkdirSync(outDir, { recursive: true });

// Material helper with caching per color/finish to keep GLB material count compact.
const mats = new Map();
function mat(color, roughness = 0.48, metalness = 0.12, extra = {}) {
  const key = JSON.stringify([color, roughness, metalness, extra]);
  if (!mats.has(key)) {
    mats.set(key, new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra }));
  }
  return mats.get(key);
}

function addBox(parent, w, h, d, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  parent.add(m);
  return m;
}

function addCyl(parent, rt, rb, h, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, seg = 16) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), material);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  parent.add(m);
  return m;
}

function groundAndCenter(group) {
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  const center = box.getCenter(new THREE.Vector3());
  for (const child of group.children) {
    child.position.x -= center.x;
    child.position.y -= box.min.y;
    child.position.z -= center.z;
  }
  group.updateMatrixWorld(true);
  return group;
}

function groundOnly(group) {
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  for (const child of group.children) {
    child.position.y -= box.min.y;
  }
  group.updateMatrixWorld(true);
  return group;
}

// 1. 42U Server Rack with stacked blades, rails & status LEDs (0.72 x 2.00 x 0.85 m)
function buildServerRack() {
  const g = new THREE.Group();
  const frame = mat('#1e2430', 0.45, 0.55);
  const darkPanel = mat('#111622', 0.55, 0.35);
  const steel = mat('#9aa5b4', 0.28, 0.78);
  const glass = mat('#94c5f8', 0.1, 0.2, { transparent: true, opacity: 0.28 });
  const ledCyan = mat('#22d3ee', 0.2, 0.1, { emissive: '#06b6d4', emissiveIntensity: 1.4 });
  const ledGreen = mat('#34d399', 0.2, 0.1, { emissive: '#10b981', emissiveIntensity: 1.4 });
  const ledAmber = mat('#fbbf24', 0.2, 0.1, { emissive: '#f59e0b', emissiveIntensity: 1.2 });

  // Plinth & outer housing
  addBox(g, 0.72, 0.06, 0.84, frame, 0, 0.03, 0);
  addBox(g, 0.72, 0.06, 0.84, frame, 0, 1.97, 0);
  addBox(g, 0.04, 1.90, 0.82, frame, -0.34, 1.0, 0);
  addBox(g, 0.04, 1.90, 0.82, frame, 0.34, 1.0, 0);
  addBox(g, 0.68, 1.90, 0.04, darkPanel, 0, 1.0, -0.40);
  // Perforated vertical steel mounting rails
  addBox(g, 0.035, 1.84, 0.03, steel, -0.27, 1.0, 0.35);
  addBox(g, 0.035, 1.84, 0.03, steel, 0.27, 1.0, 0.35);
  // 8 server blades + drive bays + telemetry LEDs
  for (let i = 0; i < 8; i++) {
    const y = 0.22 + i * 0.21;
    addBox(g, 0.52, 0.16, 0.68, i % 2 === 0 ? '#18202c' : '#202938', 0, y, 0.02);
    const bodyMat = mat(i % 2 === 0 ? '#18202c' : '#202938', 0.42, 0.5);
    g.children[g.children.length - 1].material = bodyMat;
    addBox(g, 0.48, 0.025, 0.02, steel, 0, y - 0.05, 0.365);
    // Drive slots
    for (let d = -2; d <= 1; d++) {
      addBox(g, 0.075, 0.08, 0.018, darkPanel, d * 0.09, y + 0.015, 0.365);
    }
    // Status LEDs
    addBox(g, 0.022, 0.014, 0.015, i === 2 ? ledAmber : ledGreen, 0.20, y + 0.03, 0.37);
    addBox(g, 0.022, 0.014, 0.015, ledCyan, 0.20, y - 0.01, 0.37);
  }
  // Front smoked glass door frame
  addBox(g, 0.64, 1.82, 0.012, glass, 0, 1.0, 0.405);
  addBox(g, 0.02, 0.18, 0.03, steel, 0.29, 1.05, 0.42);
  return groundAndCenter(g);
}

// 2. Benchtop Digital Oscilloscope (0.44 x 0.24 x 0.22 m)
function buildOscilloscope() {
  const g = new THREE.Group();
  const body = mat('#e8ecf2', 0.48, 0.12);
  const darkBezel = mat('#1c2432', 0.42, 0.22);
  const screenGlass = mat('#0b1628', 0.18, 0.35);
  const rubberFoot = mat('#22272f', 0.85, 0.05);
  const knobBlue = mat('#2563eb', 0.35, 0.2);
  const knobAmber = mat('#d97706', 0.35, 0.2);
  const steel = mat('#b6c0cc', 0.25, 0.82);

  // Feet & main chassis
  for (const fx of [-0.17, 0.17]) for (const fz of [-0.08, 0.08]) addBox(g, 0.04, 0.016, 0.04, rubberFoot, fx, 0.008, fz);
  addBox(g, 0.44, 0.21, 0.20, body, 0, 0.12, 0);
  // Carry handle on top
  addBox(g, 0.26, 0.016, 0.025, rubberFoot, 0, 0.238, -0.02);
  addBox(g, 0.02, 0.025, 0.025, steel, -0.12, 0.226, -0.02);
  addBox(g, 0.02, 0.025, 0.025, steel, 0.12, 0.226, -0.02);
  // Front recessed bezel + screen backing
  addBox(g, 0.41, 0.185, 0.015, darkBezel, 0, 0.12, 0.098);
  addBox(g, 0.24, 0.145, 0.008, screenGlass, -0.065, 0.125, 0.104);
  // Rotary knobs & BNC ports on right control strip
  addCyl(g, 0.018, 0.018, 0.022, knobBlue, 0.12, 0.17, 0.112, Math.PI / 2);
  addCyl(g, 0.016, 0.016, 0.022, knobAmber, 0.17, 0.17, 0.112, Math.PI / 2);
  addCyl(g, 0.015, 0.015, 0.022, knobBlue, 0.12, 0.115, 0.112, Math.PI / 2);
  addCyl(g, 0.015, 0.015, 0.022, knobAmber, 0.17, 0.115, 0.112, Math.PI / 2);
  for (let i = 0; i < 3; i++) addCyl(g, 0.010, 0.010, 0.024, steel, 0.095 + i * 0.042, 0.055, 0.114, Math.PI / 2);
  return groundAndCenter(g);
}

// 3. Handheld Digital Multimeter on angled stand (0.11 x 0.17 x 0.12 m)
function buildMultimeter() {
  const g = new THREE.Group();
  const holster = mat('#eab308', 0.55, 0.08);
  const darkBody = mat('#1e242d', 0.5, 0.15);
  const lcd = mat('#94a89a', 0.28, 0.1);
  const red = mat('#dc2626', 0.4, 0.1);
  const black = mat('#111827', 0.5, 0.1);

  // Rear kickstand
  addBox(g, 0.07, 0.09, 0.012, darkBody, 0, 0.045, -0.04, 0.45, 0, 0);
  // Tilted multimeter housing
  const tilt = new THREE.Group();
  tilt.position.set(0, 0.09, 0.01);
  tilt.rotation.x = -0.45;
  addBox(tilt, 0.105, 0.185, 0.042, holster, 0, 0, 0);
  addBox(tilt, 0.088, 0.168, 0.046, darkBody, 0, 0, 0.002);
  addBox(tilt, 0.068, 0.042, 0.008, lcd, 0, 0.048, 0.024);
  addCyl(tilt, 0.024, 0.024, 0.012, darkBody, 0, -0.006, 0.024, Math.PI / 2);
  addBox(tilt, 0.008, 0.042, 0.006, holster, 0, -0.006, 0.031, 0, 0, 0.35);
  // Probe jacks
  addCyl(tilt, 0.008, 0.008, 0.01, red, -0.024, -0.062, 0.025, Math.PI / 2);
  addCyl(tilt, 0.008, 0.008, 0.01, black, 0, -0.062, 0.025, Math.PI / 2);
  addCyl(tilt, 0.008, 0.008, 0.01, red, 0.024, -0.062, 0.025, Math.PI / 2);
  g.add(tilt);
  return groundAndCenter(g);
}

// 4. PCB Prototype Rig on ESD Mat (0.34 x 0.08 x 0.24 m)
function buildPcbRig() {
  const g = new THREE.Group();
  const esd = mat('#1e293b', 0.78, 0.05);
  const pcb = mat('#15803d', 0.38, 0.18);
  const brass = mat('#d97706', 0.25, 0.85);
  const ic = mat('#111827', 0.45, 0.2);
  const aluminum = mat('#cbd5e1', 0.22, 0.85);
  const led = mat('#22c55e', 0.2, 0.1, { emissive: '#22c55e', emissiveIntensity: 1.4 });
  const header = mat('#0f172a', 0.5, 0.1);

  addBox(g, 0.34, 0.008, 0.24, esd, 0, 0.004, 0);
  // 4 brass standoffs
  for (const sx of [-0.11, 0.11]) for (const sz of [-0.07, 0.07]) addCyl(g, 0.006, 0.006, 0.022, brass, sx, 0.019, sz);
  // FR-4 board
  addBox(g, 0.26, 0.008, 0.18, pcb, 0, 0.032, 0);
  // Main QFP IC + gold heatsink fins
  addBox(g, 0.048, 0.01, 0.048, ic, -0.02, 0.041, 0);
  for (let i = -2; i <= 2; i++) addBox(g, 0.036, 0.014, 0.003, aluminum, -0.02, 0.051, i * 0.008);
  // Electrolytic capacitors + pin headers + USB connector + power LED
  addCyl(g, 0.01, 0.01, 0.026, aluminum, 0.065, 0.049, -0.04);
  addCyl(g, 0.01, 0.01, 0.026, aluminum, 0.065, 0.049, -0.012);
  addBox(g, 0.10, 0.016, 0.018, header, 0, 0.044, -0.065);
  addBox(g, 0.032, 0.018, 0.028, aluminum, -0.115, 0.045, 0.03);
  addBox(g, 0.008, 0.006, 0.008, led, 0.09, 0.039, 0.055);
  return groundAndCenter(g);
}

// 5. Digital Caliper Set in Fitted Case (0.28 x 0.04 x 0.14 m)
function buildCaliperSet() {
  const g = new THREE.Group();
  const caseMat = mat('#1f2937', 0.65, 0.15);
  const foam = mat('#334155', 0.9, 0.02);
  const steel = mat('#d1d5db', 0.22, 0.88);
  const housing = mat('#0f172a', 0.4, 0.2);
  const lcd = mat('#94a3b8', 0.2, 0.1);

  addBox(g, 0.28, 0.024, 0.14, caseMat, 0, 0.012, 0);
  addBox(g, 0.26, 0.008, 0.12, foam, 0, 0.024, 0);
  // Caliper beam + fixed jaw + sliding jaw + LCD readout
  addBox(g, 0.22, 0.006, 0.018, steel, 0.01, 0.031, -0.01);
  addBox(g, 0.018, 0.006, 0.07, steel, -0.09, 0.031, 0.015);
  addBox(g, 0.018, 0.006, 0.07, steel, -0.035, 0.031, 0.015);
  addBox(g, 0.058, 0.014, 0.034, housing, -0.022, 0.036, -0.01);
  addBox(g, 0.042, 0.004, 0.018, lcd, -0.022, 0.044, -0.01);
  return groundAndCenter(g);
}

// 6. Benchtop Micro-Centrifuge (0.28 x 0.24 x 0.32 m)
function buildMicroCentrifuge() {
  const g = new THREE.Group();
  const shell = mat('#f1f5f9', 0.35, 0.1);
  const accent = mat('#0d9488', 0.4, 0.15);
  const visor = mat('#334155', 0.15, 0.35, { transparent: true, opacity: 0.72 });
  const panel = mat('#0f172a', 0.35, 0.2);
  const led = mat('#2dd4bf', 0.2, 0.1, { emissive: '#14b8a6', emissiveIntensity: 1.2 });

  addBox(g, 0.26, 0.13, 0.30, shell, 0, 0.07, 0);
  addCyl(g, 0.115, 0.125, 0.055, shell, 0, 0.155, -0.02, 0, 0, 0, 24);
  addCyl(g, 0.065, 0.065, 0.012, visor, 0, 0.184, -0.02, 0, 0, 0, 24);
  addBox(g, 0.265, 0.016, 0.305, accent, 0, 0.13, 0);
  // Front angled display control panel
  addBox(g, 0.22, 0.08, 0.04, panel, 0, 0.065, 0.142, -0.35, 0, 0);
  addBox(g, 0.11, 0.032, 0.008, led, -0.03, 0.072, 0.16, -0.35, 0, 0);
  return groundAndCenter(g);
}

// 7. PCR Thermocycler (0.28 x 0.26 x 0.34 m)
function buildPcrThermocycler() {
  const g = new THREE.Group();
  const body = mat('#e2e8f0', 0.38, 0.12);
  const lid = mat('#94a3b8', 0.25, 0.75);
  const navy = mat('#1e3a8a', 0.42, 0.18);
  const screen = mat('#0ea5e9', 0.2, 0.1, { emissive: '#0284c7', emissiveIntensity: 0.9 });
  const dark = mat('#1e293b', 0.6, 0.15);

  addBox(g, 0.26, 0.16, 0.32, body, 0, 0.08, 0);
  addBox(g, 0.27, 0.025, 0.03, navy, 0, 0.15, 0.155);
  // Heated lid + silver latch lever
  addBox(g, 0.22, 0.055, 0.21, lid, 0, 0.188, -0.035);
  addBox(g, 0.08, 0.018, 0.025, dark, 0, 0.22, 0.04);
  // Angled touchscreen
  addBox(g, 0.19, 0.09, 0.03, dark, 0, 0.085, 0.16, -0.45, 0, 0);
  addBox(g, 0.16, 0.068, 0.006, screen, 0, 0.089, 0.174, -0.45, 0, 0);
  // Side cooling louvers
  for (let i = 0; i < 4; i++) addBox(g, 0.006, 0.09, 0.022, dark, 0.132, 0.08, -0.06 + i * 0.045);
  return groundAndCenter(g);
}

// 8. Chemical Fume Hood (1.35 x 2.15 x 0.85 m)
function buildChemicalFumeHood() {
  const g = new THREE.Group();
  const cabinet = mat('#e2e8f0', 0.45, 0.12);
  const accentTeal = mat('#0d9488', 0.45, 0.15);
  const epoxy = mat('#1e293b', 0.35, 0.12);
  const interior = mat('#f8fafc', 0.6, 0.05);
  const sashGlass = mat('#bae6fd', 0.08, 0.15, { transparent: true, opacity: 0.32 });
  const steel = mat('#cbd5e1', 0.25, 0.82);

  // Lower reagent storage cabinet
  addBox(g, 1.35, 0.84, 0.82, cabinet, 0, 0.42, 0);
  addBox(g, 0.62, 0.74, 0.02, accentTeal, -0.33, 0.43, 0.415);
  addBox(g, 0.62, 0.74, 0.02, accentTeal, 0.33, 0.43, 0.415);
  addBox(g, 0.02, 0.14, 0.03, steel, -0.06, 0.48, 0.43);
  addBox(g, 0.02, 0.14, 0.03, steel, 0.06, 0.48, 0.43);
  // Chemical-resistant black epoxy benchtop
  addBox(g, 1.38, 0.05, 0.86, epoxy, 0, 0.865, 0.01);
  // Upper hood enclosure (pillars, back baffle, top exhaust plenum)
  addBox(g, 0.08, 1.24, 0.82, cabinet, -0.635, 1.51, 0);
  addBox(g, 0.08, 1.24, 0.82, cabinet, 0.635, 1.51, 0);
  addBox(g, 1.19, 1.12, 0.05, interior, 0, 1.45, -0.36);
  addBox(g, 1.35, 0.24, 0.82, cabinet, 0, 2.02, 0);
  // Exhaust duct collar on roof
  addCyl(g, 0.15, 0.15, 0.18, steel, 0, 2.22, -0.15, 0, 0, 0, 20);
  // Tempered glass sliding sash + airfoil handle
  addBox(g, 1.16, 0.68, 0.014, sashGlass, 0, 1.42, 0.38);
  addBox(g, 1.18, 0.04, 0.03, steel, 0, 1.07, 0.385);
  // Airflow gauge on right pillar
  addBox(g, 0.055, 0.09, 0.02, epoxy, 0.635, 1.62, 0.415);
  return groundAndCenter(g);
}

// 9. Biosafety Cabinet Class II (1.28 x 2.05 x 0.80 m)
function buildBiosafetyCabinet() {
  const g = new THREE.Group();
  const steelFrame = mat('#334155', 0.45, 0.65);
  const body = mat('#f1f5f9', 0.38, 0.15);
  const stainless = mat('#cbd5e1', 0.25, 0.85);
  const glass = mat('#dbeafe', 0.08, 0.15, { transparent: true, opacity: 0.32 });
  const uv = mat('#818cf8', 0.2, 0.1, { emissive: '#6366f1', emissiveIntensity: 0.8 });

  // Welded tubular stand
  for (const lx of [-0.58, 0.58]) for (const lz of [-0.34, 0.34]) addBox(g, 0.055, 0.78, 0.055, steelFrame, lx, 0.39, lz);
  addBox(g, 1.18, 0.045, 0.05, steelFrame, 0, 0.16, -0.34);
  // Stainless steel deck + upper cabinet
  addBox(g, 1.28, 0.06, 0.78, stainless, 0, 0.81, 0);
  addBox(g, 0.07, 1.16, 0.76, body, -0.605, 1.42, 0);
  addBox(g, 0.07, 1.16, 0.76, body, 0.605, 1.42, 0);
  addBox(g, 1.14, 1.0, 0.06, stainless, 0, 1.34, -0.34);
  addBox(g, 1.28, 0.32, 0.78, body, 0, 1.88, 0);
  addBox(g, 1.04, 0.025, 0.025, uv, 0, 1.70, -0.18);
  // Sloped glass front sash
  addBox(g, 1.12, 0.66, 0.014, glass, 0, 1.34, 0.35, -0.12, 0, 0);
  return groundAndCenter(g);
}

// 10. 3-Axis Enclosed CNC Machining Center (1.85 x 2.05 x 1.35 m)
function buildCncMachine() {
  const g = new THREE.Group();
  const housing = mat('#1e3a8a', 0.42, 0.35);
  const darkMetal = mat('#1f2937', 0.48, 0.55);
  const amberTrim = mat('#d97706', 0.4, 0.25);
  const steel = mat('#cbd5e1', 0.24, 0.85);
  const windowGlass = mat('#93c5fd', 0.1, 0.2, { transparent: true, opacity: 0.3 });
  const beaconGreen = mat('#22c55e', 0.2, 0.1, { emissive: '#16a34a', emissiveIntensity: 1.2 });
  const screen = mat('#0ea5e9', 0.2, 0.1, { emissive: '#0284c7', emissiveIntensity: 0.8 });

  // Heavy cast base & enclosure
  addBox(g, 1.82, 0.76, 1.30, darkMetal, 0, 0.38, 0);
  addBox(g, 1.82, 1.18, 1.28, housing, 0, 1.35, -0.01);
  // Machining bay cut-in & spindle + T-slot bed
  addBox(g, 1.14, 0.82, 0.82, steel, -0.08, 1.22, 0.20);
  addCyl(g, 0.075, 0.065, 0.38, darkMetal, -0.08, 1.44, 0.18);
  addBox(g, 0.82, 0.08, 0.44, darkMetal, -0.08, 0.86, 0.18);
  // Dual polycarbonate sliding doors
  addBox(g, 0.56, 0.80, 0.018, windowGlass, -0.35, 1.22, 0.64);
  addBox(g, 0.56, 0.80, 0.018, windowGlass, 0.21, 1.22, 0.64);
  addBox(g, 1.84, 0.055, 0.04, amberTrim, 0, 0.78, 0.65);
  // Operator pendant panel on right
  addBox(g, 0.32, 0.46, 0.10, darkMetal, 0.72, 1.36, 0.68, 0, -0.25, 0);
  addBox(g, 0.24, 0.18, 0.01, screen, 0.71, 1.44, 0.73, 0, -0.25, 0);
  // 3-color signal tower light on roof
  addCyl(g, 0.018, 0.018, 0.18, steel, 0.68, 2.02, 0.35);
  addCyl(g, 0.035, 0.035, 0.10, beaconGreen, 0.68, 2.13, 0.35);
  return groundAndCenter(g);
}

// 11. Dual-Column Universal Tensile Tester (0.88 x 1.90 x 0.62 m)
function buildTensileTester() {
  const g = new THREE.Group();
  const base = mat('#1e293b', 0.45, 0.45);
  const aluminum = mat('#cbd5e1', 0.24, 0.85);
  const steel = mat('#64748b', 0.32, 0.78);
  const safety = mat('#d97706', 0.4, 0.2);

  addBox(g, 0.86, 0.42, 0.60, base, 0, 0.21, 0);
  addBox(g, 0.88, 0.05, 0.62, safety, 0, 0.43, 0);
  // Twin vertical columns + upper crosshead + moving load crosshead
  addBox(g, 0.09, 1.36, 0.11, aluminum, -0.32, 1.13, 0);
  addBox(g, 0.09, 1.36, 0.11, aluminum, 0.32, 1.13, 0);
  addBox(g, 0.84, 0.14, 0.26, base, 0, 1.82, 0);
  addBox(g, 0.72, 0.12, 0.22, steel, 0, 1.18, 0);
  // Upper & lower tensile grips + test specimen bar
  addCyl(g, 0.045, 0.045, 0.14, steel, 0, 1.05, 0);
  addCyl(g, 0.045, 0.045, 0.14, steel, 0, 0.56, 0);
  addCyl(g, 0.012, 0.012, 0.40, aluminum, 0, 0.80, 0);
  return groundAndCenter(g);
}

// 12. Industrial Selective Pallet Rack with Stacked Cartons (1.90 x 2.20 x 0.90 m)
function buildPalletRack() {
  const g = new THREE.Group();
  const uprightBlue = mat('#1d4ed8', 0.45, 0.45);
  const beamOrange = mat('#ea580c', 0.42, 0.25);
  const wood = mat('#b48a5a', 0.78, 0.04);
  const carton = mat('#d6b283', 0.82, 0.02);
  const wrap = mat('#94a3b8', 0.3, 0.1);

  for (const x of [-0.90, 0.90]) {
    for (const z of [-0.40, 0.40]) addBox(g, 0.07, 2.20, 0.07, uprightBlue, x, 1.10, z);
    addBox(g, 0.04, 0.04, 0.82, uprightBlue, x, 0.55, 0);
    addBox(g, 0.04, 0.04, 0.82, uprightBlue, x, 1.45, 0);
  }
  for (const levelY of [0.16, 1.12]) {
    addBox(g, 1.84, 0.07, 0.05, beamOrange, 0, levelY, 0.40);
    addBox(g, 1.84, 0.07, 0.05, beamOrange, 0, levelY, -0.40);
    // Two pallets per shelf + strapped boxes
    for (const px of [-0.44, 0.44]) {
      addBox(g, 0.78, 0.08, 0.74, wood, px, levelY + 0.075, 0);
      addBox(g, 0.70, 0.52, 0.64, carton, px, levelY + 0.375, 0);
      addBox(g, 0.71, 0.025, 0.65, wrap, px, levelY + 0.38, 0);
    }
  }
  return groundAndCenter(g);
}

// 13. QA Conveyor Belt Bay with Inspection Cartons (1.90 x 0.98 x 0.78 m)
function buildConveyorBelt() {
  const g = new THREE.Group();
  const frame = mat('#475569', 0.42, 0.68);
  const belt = mat('#1e293b', 0.82, 0.08);
  const roller = mat('#cbd5e1', 0.25, 0.85);
  const carton = mat('#d6b283', 0.8, 0.02);
  const estop = mat('#dc2626', 0.35, 0.15);

  for (const lx of [-0.82, 0, 0.82]) for (const lz of [-0.32, 0.32]) addBox(g, 0.06, 0.76, 0.06, frame, lx, 0.38, lz);
  addBox(g, 1.88, 0.11, 0.74, frame, 0, 0.80, 0);
  addBox(g, 1.84, 0.04, 0.64, belt, 0, 0.86, 0);
  for (let i = -4; i <= 4; i++) addCyl(g, 0.02, 0.02, 0.66, roller, i * 0.20, 0.86, 0, Math.PI / 2);
  // Staged QA cartons + E-stop box
  addBox(g, 0.42, 0.28, 0.38, carton, -0.42, 1.02, 0);
  addBox(g, 0.36, 0.22, 0.34, carton, 0.34, 0.99, 0.02);
  addBox(g, 0.10, 0.12, 0.08, frame, 0.88, 0.82, 0.39);
  addCyl(g, 0.022, 0.022, 0.03, estop, 0.88, 0.84, 0.44, Math.PI / 2);
  return groundAndCenter(g);
}

// 14. Rugged Industrial WMS Barcode Scanner in Cradle (0.14 x 0.21 x 0.16 m)
function buildWmsScanner() {
  const g = new THREE.Group();
  const dark = mat('#1f2937', 0.55, 0.15);
  const yellow = mat('#eab308', 0.45, 0.1);
  const laser = mat('#ef4444', 0.2, 0.1, { emissive: '#ef4444', emissiveIntensity: 1.4 });

  addBox(g, 0.12, 0.024, 0.14, dark, 0, 0.012, 0);
  addBox(g, 0.06, 0.08, 0.06, dark, 0, 0.055, -0.02, 0.25, 0, 0);
  // Handle + head
  addBox(g, 0.036, 0.12, 0.042, dark, 0, 0.10, 0.01, -0.25, 0, 0);
  addBox(g, 0.056, 0.055, 0.11, yellow, 0, 0.175, 0.02, 0.15, 0, 0);
  addBox(g, 0.042, 0.032, 0.012, laser, 0, 0.17, 0.072, 0.15, 0, 0);
  return groundAndCenter(g);
}

// 15. Clinical Multi-Drawer Medication Cart (0.74 x 1.02 x 0.54 m)
function buildMedCart() {
  const g = new THREE.Group();
  const body = mat('#f1f5f9', 0.38, 0.15);
  const steel = mat('#cbd5e1', 0.22, 0.85);
  const drawerBlue = mat('#0284c7', 0.45, 0.1);
  const drawerTeal = mat('#0d9488', 0.45, 0.1);
  const sharpsRed = mat('#e11d48', 0.45, 0.1);
  const wheel = mat('#1e293b', 0.75, 0.1);

  for (const wx of [-0.28, 0.28]) for (const wz of [-0.19, 0.19]) addCyl(g, 0.042, 0.042, 0.03, wheel, wx, 0.042, wz, 0, 0, Math.PI / 2);
  addBox(g, 0.70, 0.82, 0.50, body, 0, 0.50, 0);
  addBox(g, 0.73, 0.03, 0.53, steel, 0, 0.925, 0);
  // 4 color-coded locking medication drawers
  const drawerColors = [drawerTeal, drawerTeal, drawerBlue, sharpsRed];
  for (let i = 0; i < 4; i++) {
    const dy = 0.78 - i * 0.17;
    addBox(g, 0.62, 0.135, 0.02, drawerColors[i], 0, dy, 0.255);
    addBox(g, 0.22, 0.014, 0.022, steel, 0, dy + 0.01, 0.27);
  }
  // Push handle & side sharps bin
  addBox(g, 0.03, 0.03, 0.40, steel, -0.39, 0.92, 0);
  addBox(g, 0.12, 0.26, 0.18, sharpsRed, 0.41, 0.68, 0);
  return groundAndCenter(g);
}

// 16. Unbranded Triple-Panel Promo Display Stand (1.50 x 1.55 x 0.48 m)
function buildPromoStand() {
  const g = new THREE.Group();
  const base = mat('#1e293b', 0.42, 0.45);
  const frameOak = mat('#b48a5a', 0.58, 0.06);
  const panel1 = mat('#0f766e', 0.48, 0.08);
  const panel2 = mat('#f8fafc', 0.52, 0.04);
  const panel3 = mat('#d97706', 0.48, 0.08);
  const steel = mat('#cbd5e1', 0.25, 0.8);

  addBox(g, 1.46, 0.06, 0.44, base, 0, 0.03, 0);
  addBox(g, 1.42, 1.38, 0.04, frameOak, 0, 0.75, -0.05);
  addBox(g, 0.38, 1.16, 0.02, panel1, -0.46, 0.78, -0.015);
  addBox(g, 0.38, 1.16, 0.02, panel2, 0, 0.78, -0.015);
  addBox(g, 0.38, 1.16, 0.02, panel3, 0.46, 0.78, -0.015);
  // Brochure pockets on lower rail
  for (const px of [-0.46, 0, 0.46]) addBox(g, 0.28, 0.18, 0.08, steel, px, 0.24, 0.06);
  return groundAndCenter(g);
}

// 17. UV-Vis Spectrophotometer (0.38 x 0.20 x 0.32 m)
function buildUvVisSpec() {
  const g = new THREE.Group();
  const body = mat('#f8fafc', 0.36, 0.12);
  const dark = mat('#1e293b', 0.45, 0.2);
  const accent = mat('#0284c7', 0.38, 0.15);
  const oled = mat('#38bdf8', 0.2, 0.1, { emissive: '#0284c7', emissiveIntensity: 0.9 });

  addBox(g, 0.36, 0.15, 0.30, body, 0, 0.075, 0);
  addBox(g, 0.14, 0.035, 0.16, dark, -0.08, 0.165, -0.02);
  addBox(g, 0.365, 0.015, 0.305, accent, 0, 0.145, 0);
  addBox(g, 0.16, 0.065, 0.03, dark, 0.08, 0.12, 0.13, -0.5, 0, 0);
  addBox(g, 0.13, 0.045, 0.008, oled, 0.08, 0.124, 0.144, -0.5, 0, 0);
  return groundAndCenter(g);
}

// 18. Micropipette Carousel Rack with 4 Pipettes (0.18 x 0.28 x 0.18 m)
function buildMicropipetteRack() {
  const g = new THREE.Group();
  const base = mat('#e2e8f0', 0.38, 0.15);
  const steel = mat('#94a3b8', 0.25, 0.8);
  const pipWhite = mat('#f8fafc', 0.35, 0.1);
  const caps = ['#0284c7', '#0d9488', '#d97706', '#e11d48'];

  addCyl(g, 0.08, 0.09, 0.02, base, 0, 0.01, 0, 0, 0, 0, 20);
  addCyl(g, 0.012, 0.012, 0.24, steel, 0, 0.13, 0);
  addCyl(g, 0.065, 0.065, 0.012, base, 0, 0.21, 0, 0, 0, 0, 20);
  caps.forEach((c, idx) => {
    const a = (idx / 4) * Math.PI * 2;
    const px = Math.cos(a) * 0.055;
    const pz = Math.sin(a) * 0.055;
    addCyl(g, 0.006, 0.003, 0.17, pipWhite, px, 0.14, pz);
    addCyl(g, 0.011, 0.011, 0.035, mat(c, 0.4, 0.1), px, 0.23, pz);
  });
  return groundAndCenter(g);
}

// 19. Architectural Walnut Workstation Desk + Single Ergonomic Chair (1.85 x 0.96 x 1.50 m, slab at y=0.75m, z=0 center)
function buildArchitecturalDesk() {
  const g = new THREE.Group();
  const walnut = mat('#8c6239', 0.46, 0.06);
  const darkSteel = mat('#1e293b', 0.48, 0.45);
  const feltMat = mat('#27303f', 0.90, 0.02);
  const brushed = mat('#cbd5e1', 0.25, 0.80);
  const brass = mat('#c89d54', 0.28, 0.78);
  const fabric = mat('#334155', 0.82, 0.04);

  // Legs + side stretchers + cable modesty panel
  for (const lx of [-0.84, 0.84]) {
    addBox(g, 0.048, 0.71, 0.055, darkSteel, lx, 0.355, -0.36);
    addBox(g, 0.048, 0.71, 0.055, darkSteel, lx, 0.355, 0.36);
    addBox(g, 0.052, 0.032, 0.78, darkSteel, lx, 0.016, 0);
  }
  addBox(g, 1.68, 0.34, 0.024, darkSteel, 0, 0.50, -0.34);
  // Desktop slab (top surface strictly flat at y = 0.750m)
  addBox(g, 1.85, 0.044, 0.86, walnut, 0, 0.728, 0);
  // Wool felt desk pad + brushed grommet
  addBox(g, 0.86, 0.004, 0.42, feltMat, 0, 0.752, 0.14);
  addCyl(g, 0.038, 0.038, 0.006, brushed, 0.48, 0.752, -0.31, 0, 0, 0, 20);
  // Articulated brass & charcoal task lamp on back-left corner
  addCyl(g, 0.075, 0.082, 0.018, darkSteel, -0.72, 0.759, -0.26, 0, 0, 0, 20);
  addCyl(g, 0.010, 0.012, 0.28, brass, -0.72, 0.89, -0.28, 0.18, 0, -0.1);
  addCyl(g, 0.010, 0.010, 0.22, brass, -0.66, 1.00, -0.20, -0.65, 0, 0.2);
  addCyl(g, 0.045, 0.068, 0.09, darkSteel, -0.59, 0.96, -0.11, 0.35, 0, -0.25, 18);

  // Single ergonomic rolling chair cleanly positioned at z = +0.58 facing -Z
  const cz = 0.58;
  addCyl(g, 0.024, 0.028, 0.36, darkSteel, 0, 0.22, cz);
  for (let a = 0; a < 5; a++) {
    const ang = (a / 5) * Math.PI * 2;
    addBox(g, 0.03, 0.022, 0.28, darkSteel, Math.sin(ang) * 0.14, 0.045, cz + Math.cos(ang) * 0.14, 0, ang, 0);
    addCyl(g, 0.022, 0.022, 0.028, darkSteel, Math.sin(ang) * 0.27, 0.022, cz + Math.cos(ang) * 0.27, 0, ang, Math.PI / 2, 12);
  }
  addBox(g, 0.46, 0.06, 0.44, fabric, 0, 0.44, cz);
  addBox(g, 0.44, 0.46, 0.05, fabric, 0, 0.72, cz + 0.21, 0.08, 0, 0);
  addBox(g, 0.04, 0.14, 0.24, darkSteel, -0.25, 0.55, cz + 0.02);
  addBox(g, 0.04, 0.14, 0.24, darkSteel, 0.25, 0.55, cz + 0.02);

  return groundOnly(g);
}

// 20. Solid Architectural Conference Table + 6 Upholstered Chairs (3.40 x 0.94 x 1.76 m, tabletop at y=0.76m)
function buildConferenceTableSet() {
  const g = new THREE.Group();
  const walnut = mat('#a67c52', 0.44, 0.06);
  const darkTrim = mat('#1e293b', 0.45, 0.35);
  const steel = mat('#cbd5e1', 0.26, 0.80);
  const fabric = mat('#64748b', 0.84, 0.04);
  const led = mat('#10b981', 0.2, 0.1, { emissive: '#10b981', emissiveIntensity: 1.0 });

  // Dual architectural pedestals + floor plates
  for (const px of [-0.95, 0.95]) {
    addCyl(g, 0.30, 0.32, 0.024, darkTrim, px, 0.012, 0, 0, 0, 0, 24);
    addCyl(g, 0.16, 0.19, 0.70, darkTrim, px, 0.36, 0, 0, 0, 0, 24);
  }
  // Solid walnut conference slab (exact flat top y = 0.760m, no backfaces or holes)
  addBox(g, 3.36, 0.03, 1.32, darkTrim, 0, 0.715, 0);
  addBox(g, 3.40, 0.052, 1.38, walnut, 0, 0.734, 0);
  // Subtle recessed center power & HDMI hub (flush top y = 0.766m, low-profile)
  addBox(g, 0.24, 0.010, 0.14, steel, 0, 0.762, 0);
  addBox(g, 0.03, 0.004, 0.014, led, 0.08, 0.768, 0.04);

  // 4 sleek ergonomic chairs (2 per side at cx = +-0.88 so center line stays clear for laptop & screen sightlines)
  for (const side of [-1, 1]) {
    for (const cx of [-0.88, 0.88]) {
      const cz = side * 0.86;
      addCyl(g, 0.022, 0.026, 0.34, darkTrim, cx, 0.21, cz);
      for (let a = 0; a < 5; a++) {
        const ang = (a / 5) * Math.PI * 2;
        addBox(g, 0.026, 0.018, 0.24, darkTrim, cx + Math.sin(ang) * 0.12, 0.036, cz + Math.cos(ang) * 0.12, 0, ang, 0);
      }
      addBox(g, 0.44, 0.055, 0.42, fabric, cx, 0.43, cz);
      addBox(g, 0.42, 0.44, 0.045, fabric, cx, 0.68, cz + side * 0.19, side * 0.06, 0, 0);
      addBox(g, 0.035, 0.13, 0.22, darkTrim, cx - 0.23, 0.54, cz);
      addBox(g, 0.035, 0.13, 0.22, darkTrim, cx + 0.23, 0.54, cz);
    }
  }
  return groundOnly(g);
}

// 21. Brushed Aluminum Ultrabook Laptop with Angled Display Hinge (0.44 x 0.30 x 0.32 m)
function buildWorkLaptop() {
  const g = new THREE.Group();
  const alu = mat('#cbd5e1', 0.28, 0.72);
  const darkKeys = mat('#1e293b', 0.68, 0.12);
  const bezel = mat('#0f172a', 0.35, 0.2);

  // Base chassis + recessed keyboard + trackpad
  addBox(g, 0.44, 0.016, 0.30, alu, 0, 0.008, 0);
  addBox(g, 0.37, 0.004, 0.13, darkKeys, 0, 0.017, -0.04);
  addBox(g, 0.13, 0.002, 0.085, mat('#94a3b8', 0.35, 0.5), 0, 0.017, 0.085);

  // Hinged display tilted backwards -0.22 rad so +Z faces trainee cleanly
  const hinge = new THREE.Group();
  hinge.position.set(0, 0.016, -0.145);
  hinge.rotation.x = -0.22;
  addBox(hinge, 0.44, 0.275, 0.008, alu, 0, 0.138, 0);
  const screenBezel = addBox(hinge, 0.415, 0.252, 0.004, bezel, 0, 0.140, 0.0045);
  screenBezel.name = 'laptop_screen_face';
  g.add(hinge);

  groundAndCenter(g);
  const b = new THREE.Box3().setFromObject(screenBezel);
  const c = b.getCenter(new THREE.Vector3());
  console.log('work-laptop centered screen offset:', [Number(c.x.toFixed(4)), Number(c.y.toFixed(4)), Number((c.z + 0.0045).toFixed(4))]);
  return g;
}

const MODELS = [
  ['server-rack-led.glb', buildServerRack],
  ['oscilloscope.glb', buildOscilloscope],
  ['digital-multimeter.glb', buildMultimeter],
  ['pcb-prototype-rig.glb', buildPcbRig],
  ['caliper-set.glb', buildCaliperSet],
  ['micro-centrifuge.glb', buildMicroCentrifuge],
  ['pcr-thermocycler.glb', buildPcrThermocycler],
  ['chemical-fume-hood.glb', buildChemicalFumeHood],
  ['biosafety-cabinet.glb', buildBiosafetyCabinet],
  ['cnc-machine.glb', buildCncMachine],
  ['tensile-tester.glb', buildTensileTester],
  ['pallet-rack.glb', buildPalletRack],
  ['conveyor-belt-bay.glb', buildConveyorBelt],
  ['wms-barcode-scanner.glb', buildWmsScanner],
  ['med-cart.glb', buildMedCart],
  ['promo-stand.glb', buildPromoStand],
  ['uv-vis-spec.glb', buildUvVisSpec],
  ['micropipette-rack.glb', buildMicropipetteRack],
  ['architectural-desk.glb', buildArchitecturalDesk],
  ['conference-table-set.glb', buildConferenceTableSet],
  ['work-laptop.glb', buildWorkLaptop],
];

const exporter = new GLTFExporter();
const loader = new GLTFLoader();

let totalBytes = 0;
for (const [filename, build] of MODELS) {
  const group = build();
  const ab = await new Promise((resolve, reject) => exporter.parse(group, resolve, reject, { binary: true }));
  const buf = Buffer.from(ab);
  if (buf.toString('ascii', 0, 4) !== 'glTF' || buf.readUInt32LE(4) !== 2 || buf.readUInt32LE(8) !== buf.length) {
    throw new Error(`Invalid GLB header in ${filename}`);
  }
  const check = await loader.parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  if (!check.scene.children.length) throw new Error(`Empty scene in ${filename}`);
  fs.writeFileSync(path.join(outDir, filename), buf);
  totalBytes += buf.length;
  console.log(`built ${filename.padEnd(26)} ${(buf.length / 1024).toFixed(1)} KB`);
}
console.log(`build-template-models: ${MODELS.length} custom GLBs built (${(totalBytes / 1024).toFixed(1)} KB total)`);
