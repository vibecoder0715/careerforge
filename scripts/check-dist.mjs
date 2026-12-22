// Pre-deploy bundle gate for static/app-ui/dist (PLAN.md Phase 6):
//   1. total size strictly < 100 MB (100,000,000 bytes, the stricter decimal reading)
//   2. no proprietary Claude fonts, no .env / keypool files
//   3. no raw secret in any text file: SECRET_PATTERNS plus the literal KEY_* values from
//      keypool.env (compared in memory, never printed)
//   4. the three self-hosted OFL fonts are present
// Exit code 1 on any failure. Output never contains a key value.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const dist = path.join(root, 'static', 'app-ui', 'dist');
const LIMIT_BYTES = 100_000_000;
const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.css', '.html', '.json', '.md', '.txt', '.svg', '.map', '.xml', '.yml', '.yaml']);
const FORBIDDEN_NAME = /anthropic|\.env($|\.)|keypool/i;
const FORBIDDEN_TEXT = /Anthropic(?:Sans|Serif)WebText/;
const REQUIRED_FONTS = ['fonts/SourceSerif4-Variable.woff2', 'fonts/Inter-Variable.woff2', 'fonts/JetBrainsMono-Variable.woff2'];

// Node >= 22.18 / 24 strips TypeScript types natively, so the exact runtime patterns are reused.
const { SECRET_PATTERNS } = await import(new URL('../src/shared/secretPatterns.ts', import.meta.url).href);

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

function keypoolValues() {
  const values = [];
  for (const file of [path.resolve(root, '..', 'keypool.env'), path.join(root, 'keypool.env')]) {
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!m) continue;
      const v = m[2].trim().replace(/^['"]|['"]$/g, '');
      if (v.length >= 8) values.push({ name: m[1], buf: Buffer.from(v, 'utf8') });
    }
  }
  return values;
}

if (!fs.existsSync(dist)) {
  console.error(`check-dist: FAIL - ${path.relative(root, dist)} does not exist. Run "npm run build:ui" first.`);
  process.exit(1);
}

const files = walk(dist);
const failures = [];
let total = 0;
const secrets = keypoolValues();

for (const file of files) {
  const rel = path.relative(dist, file).split(path.sep).join('/');
  const size = fs.statSync(file).size;
  total += size;
  if (FORBIDDEN_NAME.test(path.basename(file))) failures.push(`forbidden file: ${rel}`);
  const buf = fs.readFileSync(file);
  for (const s of secrets) if (buf.includes(s.buf)) failures.push(`${rel} contains the value of ${s.name} from keypool.env`);
  if (!TEXT_EXT.has(path.extname(file).toLowerCase())) continue;
  const text = buf.toString('utf8');
  if (FORBIDDEN_TEXT.test(text)) failures.push(`${rel} references a proprietary Claude font`);
  for (const { name, re } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    const m = re.exec(text);
    if (m) failures.push(`${rel} matches secret pattern ${name} at offset ${m.index}`);
  }
}

for (const f of REQUIRED_FONTS) if (!fs.existsSync(path.join(dist, f))) failures.push(`missing self-hosted font: ${f}`);
if (!fs.existsSync(path.join(dist, 'index.html'))) failures.push('missing index.html');
if (total >= LIMIT_BYTES) failures.push(`bundle is ${(total / 1e6).toFixed(2)} MB; the limit is < 100 MB`);

const mb = (total / 1e6).toFixed(2);
const mib = (total / 1048576).toFixed(2);
console.log(`check-dist: ${files.length} files, ${mb} MB (${mib} MiB), limit < 100 MB`);
console.log(`check-dist: scanned for ${SECRET_PATTERNS.length} secret patterns and ${secrets.length} keypool value(s); fonts: Source Serif 4, Inter, JetBrains Mono`);
if (failures.length) {
  for (const f of failures.slice(0, 40)) console.error(`check-dist: FAIL - ${f}`);
  process.exit(1);
}
console.log('check-dist: PASS');
