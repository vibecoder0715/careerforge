// Phase 7 A/B proof-of-concept, measured offline on the Sample Enterprise Workspace.
// Run A = what a coding agent would read without CareerForge: the raw Jira payload plus all 11
// occupation templates, with no verifier. Run B = the CareerForge path: aliased Workflow IR,
// Tier 1 menu, only the Tier 2 contracts it needs, the in-Jira compiler and the 5 gates.
// 0 LLM tokens by default; --live also runs the Brain-to-3D probe against KEY_1 from keypool.env.
// Writes BENCHMARK.md next to package.json.
//   npm run benchmark            (deterministic)
//   npm run benchmark -- --live  (adds one tiny Gemini call)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryStore, setStore } from '../src/storage/store';
import { buildDemoWorkspace } from '../src/jira/demoSeeder';
import { scrubContextCore, scrubContextDeterministically } from '../src/privacy/piiScrubber';
import { scanForPii } from '../src/privacy/piiRescanner';
import { findSecrets, redactSecrets } from '../src/shared/secretPatterns';
import { DOMAIN_IDS, fetchTier2Contracts, getTier1Menu } from '../src/mcp/contractLoader';
import { compileFromIR } from '../src/compiler/irCompiler';
import { finalizeAndVerify } from '../src/verifier/finalizeAndVerify';
import { resetKeypoolCacheForTests } from '../src/vault/secretVault';

const here = path.dirname(fileURLToPath(import.meta.url));
const live = process.argv.includes('--live');
if (live) {
  process.env.CAREERFORGE_ALLOW_KEYPOOL = '1';
  process.env.CAREERFORGE_KEYPOOL_PATH = path.resolve(here, '..', '..', 'keypool.env');
}
resetKeypoolCacheForTests();
setStore(new MemoryStore());

const CONTROLLED_PROMPT = 'Build a realistic Day-1 onboarding simulation from our Jira project (ACME-ONBOARD) with a Windows workstation, live pitch presentation, an interactive supervisor colleague, and an end-of-shift evaluation.';
const pct = (a: number, b: number) => (b > 0 ? Math.round((1 - a / b) * 1000) / 10 : 0);
const n = (v: number) => v.toLocaleString('en-US');

async function main() {
  // ── Run A: raw context ────────────────────────────────────────────────────────────────────
  const raw = buildDemoWorkspace();
  const core = scrubContextCore(raw, 'draft_benchmark_preview');
  const rawTokens = core.result.telemetry.rawTokens;
  const rawSecrets = findSecrets(core.rawPlainText).length;
  const rawEntities = core.result.telemetry.entitiesAliased;
  let allTemplateTokens = 0;
  for (const id of DOMAIN_IDS) allTemplateTokens += (await fetchTier2Contracts(id)).totalTokens;

  // ── Run B: CareerForge ────────────────────────────────────────────────────────────────────
  const scrub = await scrubContextDeterministically(buildDemoWorkspace(), { draftId: 'draft_benchmark' });
  const irJson = JSON.stringify(scrub.workflowIR);
  const irTokens = scrub.telemetry.compiledIrTokens;
  const irLeaks = scanForPii(irJson, core.piiMap).length;
  const irSecrets = findSecrets(irJson).length;
  const tier1 = await getTier1Menu();
  const domain = 'occ-02-biz-sales-hr';
  const tier2 = await fetchTier2Contracts(`intake-router,os-windows,inob-wiring,realistic-3d,${domain}`);
  const tier2Custom = await fetchTier2Contracts('intake-router,os-windows,inob-wiring,realistic-3d,custom');
  const cartridge = compileFromIR(scrub.workflowIR, { domainPack: domain, skin: 'windows', includePitch: true, roleTitle: 'Sales Intern' });
  const verify = await finalizeAndVerify({ draftId: scrub.draftId, cartridge }, { liveProbe: live, persist: true, origin: 'compiled' });
  const gates = verify.status === 'PASS' ? verify.verificationSummary.gates : verify.gates;
  const probe = verify.status === 'PASS' ? verify.verificationSummary.probe : verify.probe;
  const cartridgeBytes = Buffer.byteLength(JSON.stringify(cartridge));

  const runA = rawTokens + allTemplateTokens;
  const runB = irTokens + tier1.estimatedTokens + tier2.totalTokens;
  const rows: Array<[string, string, string]> = [
    ['Jira context the agent reads', `${n(rawTokens)} tokens (raw JSON + ADF + comments)`, `${n(irTokens)} tokens (aliased Workflow IR, ${scrub.telemetry.savingsPct}% smaller)`],
    ['Sensitive values in the AI context', `${rawEntities} raw entities, ${rawSecrets} raw secret${rawSecrets === 1 ? '' : 's'}`, `0 raw entities (${irLeaks} rescan hits), ${irSecrets} raw secrets; ${scrub.telemetry.entitiesAliased} typed aliases`],
    ['Occupation templates read', `all ${DOMAIN_IDS.length} loaded upfront: ${n(allTemplateTokens)} tokens`, `1 (${domain}) inside Tier 2; ${tier2.skippedDomainTemplates} skipped at 0 tokens`],
    ['Build contracts', 'none (agent guesses the schema)', `Tier 1 ${n(tier1.estimatedTokens)} + Tier 2 ${n(tier2.totalTokens)} tokens (custom path: ${n(tier2Custom.totalTokens)})`],
    ['Total build context', `${n(runA)} tokens`, `${n(runB)} tokens (${pct(runB, runA)}% less)`],
    ['Verification before play', 'none', `${gates.filter((g) => g.status === 'PASS').length}/5 gates ${verify.status}${verify.status === 'FAILED' ? ` (${verify.errorCount} errors)` : ''}`],
    ['Brain-to-3D probe', 'n/a', `${probe?.connectivityMode ?? 'not_run'}${probe?.model ? ` (${probe.model}, ${probe.latencyMs} ms)` : ''}`],
    ['Playable output', 'none (code to wire by hand)', `${(cartridgeBytes / 1024).toFixed(1)} KB cartridge: ${cartridge.tasks.length} Gherkin tasks, ${cartridge.inobCharacters.length} colleague${cartridge.inobCharacters.length === 1 ? '' : 's'}, ${cartridge.osProfile.skin} OS, pitch ${cartridge.osProfile.presentationDeck.enabled ? 'on' : 'off'}`],
  ];

  const md = [
    '# A/B benchmark (Phase 7)',
    '',
    `Measured ${new Date().toISOString().slice(0, 10)} by \`npm run benchmark${live ? ' -- --live' : ''}\` on the Sample Enterprise Workspace (${scrub.workflowIR.steps.length} Jira issues). Token counts use the same estimate everywhere (characters / 4). Run A is what a coding agent reads without CareerForge: the raw Jira payload, plus the same skills pack loaded upfront instead of progressively. Run B is the CareerForge MCP path. ${live ? 'The Brain-to-3D probe made one live Gemini call.' : 'No LLM was called.'}`,
    '',
    '| Measure | Run A: agent only | Run B: agent + CareerForge MCP |',
    '| --- | --- | --- |',
    ...rows.map((r) => `| ${r.join(' | ')} |`),
    '',
    '## Re-run after deploy with a real agent',
    '',
    `Controlled prompt for both runs: "${CONTROLLED_PROMPT}"`,
    '',
    '1. Run A: give the prompt to the coding agent with no CareerForge server or skills. Record the Jira text it pulls, any real names, emails or keys it sees, and what it cannot wire (task graph, OS events, evaluator).',
    '2. Run B: connect the same agent to `https://mcp.atlassian.com/forge/<app-uuid>` with `skills/intake-router/SKILL.md` and send the same prompt. Execution Feed shows each call: `extract-jira-context-brief`, `list-tier1-menu`, `fetch-tier2-skill-contract` (one template or `custom`), `finalize-and-verify` with 5/5 gates.',
    '3. Refresh Simulations in Jira, play the new cartridge, end the shift and post the scorecard to the issue.',
    '',
  ].join('\n');
  fs.writeFileSync(path.resolve(here, '..', 'BENCHMARK.md'), redactSecrets(md));
  for (const r of rows) console.log(redactSecrets(`${r[0].padEnd(36)} A: ${r[1]}\n${''.padEnd(36)} B: ${r[2]}`));
  console.log(`\nbenchmark: wrote BENCHMARK.md (${verify.status})`);
  process.exit(verify.status === 'PASS' && irLeaks === 0 && irSecrets === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(redactSecrets(`benchmark FAIL - ${(e as Error)?.message ?? e}`));
  process.exit(1);
});
