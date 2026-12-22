// Path B replay: drives the exact rovo:mcp tool handlers (src/index.ts exports) in the order an
// external coding agent (Kiro, Claude Code, Antigravity) calls them, on the Sample Enterprise
// Workspace with an in-memory store. Proves the agent path end to end without OAuth.
//   npm run demo:harness            (scripted fallback probe, 0 LLM calls)
//   npm run demo:harness -- --live  (live Brain-to-3D probe with KEY_1/KEY_2 from keypool.env)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryStore, setStore } from '../src/storage/store';
import { resetKeypoolCacheForTests, resolveSecret } from '../src/vault/secretVault';
import { redactSecrets } from '../src/shared/secretPatterns';
import { domainTemplate } from '../src/mcp/contractLoader';
import * as handlers from '../src/index';

const here = path.dirname(fileURLToPath(import.meta.url));
const live = process.argv.includes('--live');
if (live) {
  process.env.CAREERFORGE_ALLOW_KEYPOOL = '1';
  process.env.CAREERFORGE_KEYPOOL_PATH = path.resolve(here, '..', '..', 'keypool.env');
}
resetKeypoolCacheForTests();
setStore(new MemoryStore());

const secrets: string[] = [];
// Forge passes the app context in the payload and the caller in the second argument
// (context.principal.accountId). Identity in the payload is ignored on purpose.
const ctx = { cloudId: 'demo-cloud' };
const forgeContext = (accountId: string) => ({ principal: { accountId } });
const say = (s: string) => console.log(redactSecrets(s, secrets));
type Any = Record<string, any>;
const call = async (name: keyof typeof handlers, inputs: Any) => {
  const fn = handlers[name] as unknown as (p: Any, c: Any) => Promise<Any>;
  const started = Date.now();
  const res = await fn({ ...inputs, context: ctx }, forgeContext('demo-agent-user'));
  const json = JSON.stringify(res);
  say(`-> ${String(name).padEnd(24)} ${String(res?.status ?? (Array.isArray(res?.availableKeys) ? 'OK' : 'OK')).padEnd(8)} ${(json.length / 1024).toFixed(1)} KB, ~${Math.ceil(json.length / 4)} tokens, ${Date.now() - started} ms`);
  return res;
};

async function main() {
  if (live) for (const k of ['KEY_1', 'KEY_2']) {
    const s = await resolveSecret(k);
    if (s) secrets.push(s.value);
  }
  say(`CareerForge MCP harness replay (${live ? 'live probe' : 'offline'}). Prompt: "Build a Day-1 onboarding simulation from our Jira work with a Windows workstation, a live pitch, a supervisor colleague and an end-of-shift evaluation."`);

  const brief = await call('extractContextHandler', { useDemoWorkspace: true });
  const ir = brief.workflowIR;
  say(`   draftId=${brief.draftId} steps=${ir.steps.length} aliases=${brief.telemetry.entitiesAliased} saved=${brief.telemetry.savingsPct}% domain=${ir.suggestedDomain}`);
  const tier1 = await call('listTier1Handler', {});
  say(`   tier1 ~${tier1.estimatedTokens} tokens, ${tier1.domains.length} domain lines`);
  const keys = await call('listSecretsHandler', {});
  say(`   secret names: ${keys.availableKeys.map((k: Any) => k.varName).join(', ')} (values never returned)`);
  const domain = ir.suggestedDomain === 'custom' ? 'custom' : ir.suggestedDomain;
  const tier2 = await call('fetchTier2Handler', { moduleIds: `intake-router,os-windows,inob-wiring,realistic-3d,${domain}` });
  say(`   tier2 loaded ${tier2.loaded.map((m: Any) => m.id).join(', ')}; ${tier2.skippedDomainTemplates} templates skipped at 0 tokens`);

  // The agent writes an OS profile and a colleague from the contracts it just read.
  const tpl = domainTemplate(domain);
  const os = { ...(tpl?.osProfile ?? {}), skin: 'windows', hostname: 'acme-windows-01', presentationDeck: { ...(tpl?.osProfile.presentationDeck ?? {}), enabled: true, title: 'Day-1 pitch', fallbackSlides: tpl?.osProfile.presentationDeck.fallbackSlides?.length ? tpl.osProfile.presentationDeck.fallbackSlides : [{ heading: 'Plan', bullets: ['What we will deliver'] }] } };
  const staged = await call('configOsHandler', { draftId: brief.draftId, osConfigJson: JSON.stringify(os) });
  if (staged.status !== 'STAGED') throw new Error(JSON.stringify(staged.errors?.slice(0, 5)));
  say(`   taskContract: ${staged.taskContract.triggerEvents.length} trigger events, ${staged.taskContract.stateKeys.length} state keys`);

  const lead = (ir.stakeholders as string[]).find((s) => s.startsWith('[PERSON_')) ?? '[PERSON_1] (Team Lead)';
  const alias = lead.split(' ')[0];
  const supervisor = (anchorId: string) => ({
    id: 'npc_supervisor',
    aliasName: `${alias} — Supervisor`,
    role: 'Supervisor',
    badgeColor: '#2563EB',
    glbModelId: 'char_manager_01',
    anchorId,
    secretRef: 'KEY_NPC_FAST',
    systemPrompt: `You are ${alias}, the trainee's supervisor. Check each ticket meets its acceptance criteria before it moves to Done. Keep replies under 2 sentences.`,
    initialMood: 'supportive',
    stateTriggers: [{ onEvent: 'mini_jira:status_changed', moodShift: 'supportive', spokenLine: 'Nice, I saw that ticket move. Check the acceptance criteria before the next one.' }],
    scriptedFallbackTree: [
      { intentKeyword: 'help', reply: 'Start with the Workflow brief in Files, then work the board left to right.' },
      { intentKeyword: 'done', reply: 'Great. Write your handoff notes before you present.' },
    ],
  });
  // First attempt guesses an anchor (sent as an object, as some MCP clients do).
  const firstWire = await call('wireInobHandler', { draftId: brief.draftId, charactersJson: [supervisor('reception')] });
  const room = firstWire.defaultRoom;
  say(`   default room ${room?.roomGlbId}; anchor warnings: ${(firstWire.warnings ?? []).length}`);
  // A real agent reads the warning and fixes the anchor in one pass (sent as a JSON string).
  const wired = await call('wireInobHandler', { draftId: brief.draftId, charactersJson: JSON.stringify([supervisor(room?.anchors?.[0] ?? 'reception')]) });
  if (wired.status !== 'STAGED') throw new Error(JSON.stringify(wired.errors?.slice(0, 5)));

  // No cartridgeJson: the in-Jira compiler fills world, tasks and evaluator; staged slots win.
  const result = await call('finalizeVerifyHandler', { draftId: brief.draftId });
  if (result.status !== 'PASS') {
    for (const e of (result.errors ?? []).slice(0, 12)) say(`   ${e.gate} ${e.code} @ ${e.path}: ${e.fix}`);
    throw new Error('finalize-and-verify FAILED');
  }
  const p = result.verificationSummary.probe;
  say(`   PASS ${result.verificationSummary.gates.filter((g: Any) => g.status === 'PASS').length}/5 gates · cartridge ${result.cartridgeId} · probe ${p.connectivityMode}${p.model ? ` (${p.model}, ${p.latencyMs} ms)` : ''}`);

  const finalizeAs = handlers.finalizeVerifyHandler as unknown as (p: Any, c?: Any) => Promise<Any>;
  const notMine = await finalizeAs({ draftId: brief.draftId, context: ctx }, forgeContext('someone-else'));
  say(`   ownership check: another account gets ${notMine.errors?.[0]?.code ?? notMine.status}`);
  // Identity planted in the LLM-controlled payload is ignored; no platform caller means no access.
  const spoofed = await finalizeAs({ draftId: brief.draftId, context: { ...ctx, accountId: 'demo-agent-user', principal: { accountId: 'demo-agent-user' } } });
  say(`   spoof check: payload-only identity gets ${spoofed.errors?.[0]?.code ?? spoofed.status}`);
  if (notMine.errors?.[0]?.code !== 'DRAFT_NOT_YOURS' || spoofed.errors?.[0]?.code !== 'CALLER_UNKNOWN') throw new Error('ownership checks did not hold');
  say(`demo:harness PASS. In Jira: CareerForge Studio > Simulations lists "${result.cartridgeId}" under "Built from your Jira".`);
  process.exit(0);
}

main().catch((e) => {
  console.error(redactSecrets(`demo:harness FAIL - ${(e as Error)?.message ?? e}`, secrets));
  process.exit(1);
});
