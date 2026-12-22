// Runs the exact backend packaging step of `forge deploy` (Forge CLI 16.2.0 NodeBundler, webpack,
// target node18, one entry per handler module from manifest.yml) without logging in or uploading.
// It catches bundling errors before deploy day and checks every manifest handler is exported.
// The Forge runtime wrapper is stubbed: it is fetched from the Forge CDN at deploy time and does
// not affect compilation.
//   node scripts/forge-bundle-local.mjs      (use the portable Node in .tools for CLI 16.2.0)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

const shared = await import('@forge/cli-shared');
const bundler = await import('@forge/bundler');

const logger = {
  info: (m) => m && console.log(m),
  warn: (m) => m && console.log(`warn: ${m}`),
  error: (m) => m && console.error(m),
  debug: () => {},
  trace: () => {},
  emptyLine: () => {},
};
const stubWrapper = {
  getNodeRuntimeWrapper: async () => ({ script: '/* stub wrapper */', source: 'stub', version: 'stub' }),
  getNodeRuntimeLoader: async () => ({ script: '/* stub loader */', source: 'stub', version: 'stub' }),
};

const fileReader = new shared.FileSystemReader();
const configFile = new shared.ConfigFile(fileReader, new shared.FileSystemWriter());
const handlers = await configFile.getAppHandlers();
const entryPoints = bundler.getEntryPoints(handlers);
console.log(`forge-bundle: ${handlers.length} handler(s) in ${entryPoints.length} module(s): ${entryPoints.map((e) => e.name).join(', ')}`);

const started = Date.now();
let result;
try {
  result = await bundler.getNodeBundler(logger, stubWrapper, configFile).bundle({ appDirectory: root, entryPoints });
} catch (e) {
  console.error(`forge-bundle: FAIL - ${e?.message ?? e}`);
  process.exit(1);
}

const files = [];
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else files.push({ rel: path.relative(result.outputDir, p), size: fs.statSync(p).size });
  }
};
walk(result.outputDir);
const total = files.reduce((s, f) => s + f.size, 0);
console.log(`forge-bundle: webpack OK in ${((Date.now() - started) / 1000).toFixed(1)} s, ${files.length} file(s), ${(total / 1e6).toFixed(2)} MB`);
for (const f of files.sort((a, b) => b.size - a.size).slice(0, 6)) console.log(`  ${f.rel}  ${(f.size / 1e6).toFixed(2)} MB`);

// Every manifest handler "module.export" must exist on the bundled module.
const require = createRequire(import.meta.url);
let missing = 0;
for (const entry of entryPoints) {
  const file = path.join(result.outputDir, `${entry.name}.cjs`);
  let mod;
  try {
    mod = require(file);
  } catch (e) {
    console.error(`forge-bundle: FAIL - ${entry.name}.cjs does not load in Node: ${String(e?.message ?? e).slice(0, 300)}`);
    process.exit(1);
  }
  for (const h of handlers.filter((x) => x.module === entry.name)) {
    const ok = typeof mod[h.func] === 'function';
    if (!ok) missing++;
    console.log(`  ${ok ? 'ok     ' : 'MISSING'} ${entry.name}.${h.func}`);
  }
}
if (missing) {
  console.error(`forge-bundle: FAIL - ${missing} handler(s) not exported`);
  process.exit(1);
}
console.log('forge-bundle: PASS');
process.exit(0);
