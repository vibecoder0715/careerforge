// Copies the approved runtime subset from _refs into static/app-ui/public (one Forge resource).
// Never copies _refs/chill/3d_assets/ or the unoptimized workplace/hi3d-2026-12-05-1.glb (10 MB).
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const refs = path.resolve(root, '..', '_refs');
const pub = path.join(root, 'static', 'app-ui', 'public');
const chill = path.join(refs, 'chill');
const bg = path.join(chill, 'background', 'public');
const sim = path.join(chill, 'storyboard_mock', 'dayone-sim', 'public');
const noulette = path.join(refs, 'Noulette', 'apps', 'desktop', 'public');
const uiModules = path.join(root, 'static', 'app-ui', 'node_modules');

let files = 0;
let bytes = 0;
function copy(src, dest) {
  if (!fs.existsSync(src)) throw new Error(`Missing source asset: ${src}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  files++;
  bytes += fs.statSync(dest).size;
}
function copyDir(srcDir, destDir, filter = () => true) {
  for (const name of fs.readdirSync(srcDir)) {
    const s = path.join(srcDir, name);
    if (fs.statSync(s).isDirectory()) copyDir(s, path.join(destDir, name), filter);
    else if (filter(name, s)) copy(s, path.join(destDir, name));
  }
}
const glbOnly = (name) => name.endsWith('.glb');

// 1. Office / sales / optimized Hi3D models (background/public/models).
copyDir(path.join(bg, 'models', 'interiors'), path.join(pub, 'models', 'interiors'), glbOnly);
copyDir(path.join(bg, 'models', 'sales'), path.join(pub, 'models', 'sales'), glbOnly);
copyDir(path.join(bg, 'models', 'optimized'), path.join(pub, 'models', 'optimized'), glbOnly);
// Approved single file from workplace/: the conference table set (0.4 MB). Nothing else from workplace/.
copy(path.join(bg, 'models', 'workplace', 'hi3d-modern-conference-table-set-3d-model-allparts-20261205-192425.glb'), path.join(pub, 'models', 'workplace', 'conference-table-set.glb'));
// 2. Hospital / OR models (dayone-sim/public/models).
copyDir(path.join(sim, 'models'), path.join(pub, 'models'), glbOnly);
// 3. Six rigged characters (GLB only, no VRM duplicates).
copyDir(path.join(sim, 'characters'), path.join(pub, 'characters'), glbOnly);
// 4. Floor textures used by procedural rooms (diffuse maps only, ~0.8 MB).
for (const t of ['laminate_floor_03_diff.jpg', 'marble_01_diff.jpg', 'white_plaster_02_diff.jpg']) copy(path.join(sim, 'textures', t), path.join(pub, 'textures', t));
// 5. Licenses.
copy(path.join(bg, 'MESHOPT-LICENSE.md'), path.join(pub, 'MESHOPT-LICENSE.md'));
copy(path.join(bg, 'THREE-LICENSE.txt'), path.join(pub, 'THREE-LICENSE.txt'));
// 6. Noulette (MIT) slideshow photos + agent logos, with credit.
for (const img of ['slide-1.jpg', 'slide-2.jpg', 'slide-3.jpg', 'slide-4.jpg', 'slide-5.jpg', 'manual-1.jpg', 'manual-2.jpg', 'manual-3.jpg', 'manual-4.jpg']) copy(path.join(noulette, 'images', img), path.join(pub, 'images', img));
for (const logo of ['kiro.png', 'claude-code.png', 'antigravity.png', 'codex.png']) copy(path.join(noulette, 'images', 'integrations', logo), path.join(pub, 'images', 'integrations', logo));
fs.writeFileSync(
  path.join(pub, 'images', 'CREDITS.md'),
  `# Image credits\n\nslide-1..5.jpg, manual-1..4.jpg and integrations/*.png are reused from Noulette\n(https://github.com/ - _refs/Noulette/apps/desktop/public/images) under the MIT License:\n\n${fs.readFileSync(path.join(refs, 'Noulette', 'LICENSE.md'), 'utf8')}\n`,
);
// 7. Self-hosted open-source fonts (SIL OFL 1.1) from @fontsource-variable packages.
const fonts = [
  ['@fontsource-variable/source-serif-4', 'source-serif-4-latin-wght-normal.woff2', 'SourceSerif4-Variable.woff2'],
  ['@fontsource-variable/inter', 'inter-latin-wght-normal.woff2', 'Inter-Variable.woff2'],
  ['@fontsource-variable/jetbrains-mono', 'jetbrains-mono-latin-wght-normal.woff2', 'JetBrainsMono-Variable.woff2'],
];
for (const [pkg, file, out] of fonts) {
  copy(path.join(uiModules, ...pkg.split('/'), 'files', file), path.join(pub, 'fonts', out));
  const lic = ['LICENSE', 'LICENSE.md', 'OFL.txt'].map((l) => path.join(uiModules, ...pkg.split('/'), l)).find((p) => fs.existsSync(p));
  if (lic) copy(lic, path.join(pub, 'fonts', `${out.replace(/-Variable\.woff2$/, '')}-OFL.txt`));
}

// Guards: forbidden sources must never be present.
const forbidden = [];
const walk = (d) => {
  for (const n of fs.readdirSync(d)) {
    const p = path.join(d, n);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (/Anthropic|\.env$|keypool|hi3d-2026-12-05-1\.glb$/i.test(n) && !p.includes(`optimized${path.sep}hi3d-2026-12-05-1.glb`)) forbidden.push(p);
  }
};
walk(pub);
if (forbidden.length) throw new Error(`Forbidden files in public/: ${forbidden.join(', ')}`);
console.log(`copy-assets: ${files} files, ${(bytes / 1024 / 1024).toFixed(1)} MB into static/app-ui/public`);
