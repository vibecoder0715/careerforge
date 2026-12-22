// Runs the Forge CLI 16.2.0 lint service with every client-side linter (full manifest schema,
// permissions, CSP, handler, Teamwork Graph, egress, timeout linters) without requiring
// `forge login`. Server-side lint rules still run on `forge lint` / `forge deploy` once logged in.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
process.chdir(root);

const shared = await import('@forge/cli-shared');
const cliService = await import(pathToFileURL(path.join(root, 'node_modules/@forge/cli/out/service/lint-service.js')).href);
const { reportLintResults, problemCount } = await import('@forge/lint');

const fileReader = new shared.FileSystemReader();
const fileWriter = new shared.FileSystemWriter();
const configFile = new shared.ConfigFile(fileReader, fileWriter);

// Feature-flag service stub: no remote flags, no deprecated runtimes reported offline.
const statsig = new Proxy({}, {
  get: (_t, prop) => {
    if (prop === 'getDeprecatedRuntimes') return async () => [];
    return async () => false;
  },
});

const logger = {
  info: (m) => console.log(m ?? ''),
  warn: (m) => console.log(m ?? ''),
  error: (m) => console.error(m ?? ''),
  debug: () => {},
  trace: () => {},
};

const service = new cliService.LintService(configFile, fileReader, statsig, undefined);
const environment = process.argv[2] || 'development';
const { lintResults } = await service.run(environment, { fix: false, approveRules: [], linterMode: 'client-side' }, logger);
reportLintResults(logger, lintResults, true, false);
const counts = problemCount(lintResults);
console.log(`forge-lint (client-side, CLI ${JSON.parse((await import('node:fs')).readFileSync(path.join(root, 'node_modules/@forge/cli/package.json'), 'utf8')).version}): ${counts.errors} error(s), ${counts.warnings} warning(s), ${counts.approvals} approval(s)`);
process.exit(counts.errors || counts.approvals ? 1 : 0);
