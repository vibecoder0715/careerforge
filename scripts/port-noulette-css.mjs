// Ports _refs/Noulette/apps/desktop/src/index.css into static/app-ui/src/theme/noulette.css,
// keeping every token, component style and animation, with three changes:
//   1. All proprietary 'Anthropic Sans/Serif' @font-face rules are removed.
//   2. --font-serif/--font-sans/--font-mono point at self-hosted Source Serif 4, Inter, JetBrains Mono.
//   3. Absolute /images/... URLs are removed (Forge serves from a sub-path; images load via document.baseURI in JS).
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const src = path.resolve(root, '..', '_refs', 'Noulette', 'apps', 'desktop', 'src', 'index.css');
let css = fs.readFileSync(src, 'utf8').replace(/\r\n/g, '\n');
css = css.replace(/@font-face\s*\{[^}]*\}\s*/g, '');
css = css.replace(/--font-serif:[^;]*;/, '--font-serif: "Source Serif 4", Georgia, "Times New Roman", serif;');
css = css.replace(/--font-sans:[^;]*;/, '--font-sans: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif;');
css = css.replace(/--font-mono:[^;]*;/, '--font-mono: "JetBrains Mono", Consolas, monospace;');
css = css.replace(/\/\* Anthropic Typography System \(original\) \*\//, '/* Typography: self-hosted open-source fonts (SIL OFL) */');
css = css.replace(/background-image:\s*url\('\/images\/[^']+'\);/g, 'background-image: none;');
css = css.replace(/Anthropic Sans ships only weight 400, so a thin stroke adds weight without faking bold\./, 'A thin stroke adds weight consistently across the variable fonts.');
if (/Anthropic/i.test(css)) throw new Error('Anthropic font reference survived the port');
const header = '/* Ported from Noulette (MIT) apps/desktop/src/index.css by scripts/port-noulette-css.mjs. Do not edit by hand; put CareerForge additions in careerforge.css. */\n';
const out = path.join(root, 'static', 'app-ui', 'src', 'theme', 'noulette.css');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, header + css);
console.log(`port-noulette-css: wrote ${css.length} chars`);
