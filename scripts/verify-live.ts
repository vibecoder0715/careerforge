// Live verification against Gemini using KEY_1 / KEY_2 from keypool.env (dev only).
// Six tiny generation calls: direct probe on KEY_1, direct probe on KEY_2, a simulated HTTP 429 on
// KEY_1 that must fail over to KEY_2 live, the full finalize-and-verify on the sales sample, one NPC
// turn and one evaluator run. Output is status, model, latency and connectivity mode only; every
// printed line passes through redactSecrets with the real key values, and no reply text is shown.
//   npm run verify:live
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryStore, setStore } from '../src/storage/store';
import { resolveSecret, resetKeypoolCacheForTests } from '../src/vault/secretVault';
import { clearModelCache, generateWithFailover, getCachedModel, parseJsonReply, setFetchForTests, type GeminiAttempt } from '../src/llm/gemini';
import { PROBE_PROMPT } from '../src/verifier/brain3dProbe';
import { finalizeAndVerify } from '../src/verifier/finalizeAndVerify';
import { npcRespond } from '../src/runtime/npcBridge';
import { evaluateAttempt } from '../src/runtime/aiEvaluator';
import { normalizeInobAction } from '../src/shared/osContract';
import { redactSecrets } from '../src/shared/secretPatterns';
import { SimulationCartridgeSchema } from '../src/types/cartridge';
import salesSample from '../src/samples/sample-sales-cartridge.json';

const here = path.dirname(fileURLToPath(import.meta.url));
process.env.CAREERFORGE_ALLOW_KEYPOOL = '1';
process.env.CAREERFORGE_KEYPOOL_PATH = path.resolve(here, '..', '..', 'keypool.env');
delete process.env.KEY_1;
delete process.env.KEY_2;
resetKeypoolCacheForTests();
setStore(new MemoryStore());
clearModelCache();

const secrets: string[] = [];
const out = (line: string) => console.log(redactSecrets(line, secrets));
const results: Array<{ name: string; pass: boolean }> = [];
const record = (name: string, pass: boolean, detail: string) => {
  results.push({ name, pass });
  out(`${pass ? 'PASS' : 'FAIL'}  ${name.padEnd(28)} ${detail}`);
};
const attemptsText = (a: GeminiAttempt[]) => a.map((x) => `${x.keyVar}:${x.status}`).join(' > ');

async function main() {
  const k1 = await resolveSecret('KEY_1');
  const k2 = await resolveSecret('KEY_2');
  if (k1) secrets.push(k1.value);
  if (k2) secrets.push(k2.value);
  out(`keys: KEY_1 ${k1 ? `configured (${k1.source})` : 'missing'}, KEY_2 ${k2 ? `configured (${k2.source})` : 'missing'}`);
  if (!k1 || !k2) {
    out('FAIL  both KEY_1 and KEY_2 must be present in keypool.env');
    process.exit(1);
  }

  // Instrumented fetch: counts ListModels calls per key and can force a 429 on KEY_1.
  // Keys are compared in memory only; the label is the variable name, never the value.
  const listModels: Record<string, number> = { KEY_1: 0, KEY_2: 0 };
  let force429OnKey1 = false;
  let lastGeneration: { label: string; status: number; finishReason: string; thoughts: number; output: number } | null = null;
  setFetchForTests(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    const headers = new Headers(init?.headers);
    const key = headers.get('x-goog-api-key');
    const label = key === k1.value ? 'KEY_1' : key === k2.value ? 'KEY_2' : 'OTHER';
    if (/\/models\?/.test(url) && label in listModels) listModels[label]! += 1;
    if (force429OnKey1 && label === 'KEY_1' && url.includes(':generateContent')) return new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } }), { status: 429, headers: { 'content-type': 'application/json' } });
    const res = await globalThis.fetch(input, init);
    if (url.includes(':generateContent')) {
      // Diagnostics only: HTTP status, finish reason and token counts (never content or keys).
      const meta = (await res.clone().json().catch(() => ({}))) as { candidates?: Array<{ finishReason?: string }>; usageMetadata?: { thoughtsTokenCount?: number; candidatesTokenCount?: number } };
      lastGeneration = { label, status: res.status, finishReason: meta.candidates?.[0]?.finishReason ?? '-', thoughts: meta.usageMetadata?.thoughtsTokenCount ?? 0, output: meta.usageMetadata?.candidatesTokenCount ?? 0 };
    }
    return res;
  });
  const lastMeta = () => (lastGeneration ? ` last=${lastGeneration.label}:${lastGeneration.status} finish=${lastGeneration.finishReason} thoughtTokens=${lastGeneration.thoughts} outputTokens=${lastGeneration.output}` : '');

  const probe = async (secretRef: string, purpose: 'fast' | 'eval') => {
    const res = await generateWithFailover({ secretRef, purpose, prompt: PROBE_PROMPT, json: true, maxOutputTokens: 1024, temperature: 0, timeoutMs: 15000 });
    if (!res.ok) return { res, mapped: false };
    const parsed = parseJsonReply<{ ok?: boolean; action?: string; mood?: string }>(res.text);
    return { res, mapped: parsed?.ok === true && normalizeInobAction(parsed.action) === 'wave' };
  };

  // 1. Direct probe on KEY_1 (NPC dialogue key).
  {
    const { res, mapped } = await probe('KEY_1', 'fast');
    const ok = res.ok && !res.failedOver && res.keyVar === 'KEY_1' && mapped;
    record('probe KEY_1 direct', ok, res.ok ? `model=${res.model} latency=${res.latencyMs}ms action=wave:${mapped} attempts=${attemptsText(res.attempts)}` : `reason=${res.reason} attempts=${attemptsText(res.attempts)}`);
  }
  // 2. Direct probe on KEY_2 (evaluator key).
  {
    const { res, mapped } = await probe('KEY_2', 'eval');
    const ok = res.ok && !res.failedOver && res.keyVar === 'KEY_2' && mapped;
    record('probe KEY_2 direct', ok, res.ok ? `model=${res.model} latency=${res.latencyMs}ms action=wave:${mapped} attempts=${attemptsText(res.attempts)}` : `reason=${res.reason} attempts=${attemptsText(res.attempts)}`);
  }
  // 3. Simulated 429 on KEY_1: the same request must be answered live by KEY_2.
  {
    force429OnKey1 = true;
    const { res, mapped } = await probe('KEY_1', 'fast');
    force429OnKey1 = false;
    const first = res.attempts[0];
    const ok = res.ok && res.failedOver && res.keyVar === 'KEY_2' && first?.keyVar === 'KEY_1' && first.status === 429 && mapped;
    record('failover KEY_1 429 > KEY_2', ok, res.ok ? `model=${res.model} latency=${res.latencyMs}ms failedOver=${res.failedOver} attempts=${attemptsText(res.attempts)}` : `reason=${res.reason} attempts=${attemptsText(res.attempts)}`);
  }

  const cartridge = SimulationCartridgeSchema.parse(salesSample);
  // 4. Full finalize-and-verify (5 gates) with the live Brain-to-3D probe.
  {
    const r = await finalizeAndVerify({ cartridge }, { liveProbe: true, persist: true, origin: 'sample' });
    if (r.status === 'PASS') {
      const p = r.verificationSummary.probe;
      const ok = p.connectivityMode === 'live_llm_verified';
      record('finalize-and-verify (sample)', ok, `gates=${r.verificationSummary.gates.filter((g) => g.status === 'PASS').length}/5 connectivityMode=${p.connectivityMode} keyVar=${p.keyVar} model=${p.model} latency=${p.latencyMs}ms animation=${p.animation}`);
    } else {
      record('finalize-and-verify (sample)', false, `FAILED errors=${r.errorCount} first=${r.errors.slice(0, 3).map((e) => `${e.code}@${e.path}`).join(', ')}`);
    }
  }
  // 5. One NPC turn through the play-time bridge (KEY_NPC_FAST -> KEY_1).
  {
    const npc = cartridge.inobCharacters[0]!;
    const turn = await npcRespond({ cartridge, npcId: npc.id, userText: 'Hi, I rated the bakery lead High. What should I do next?', firedEvents: ['sim:started', 'vfs:file_saved'] });
    record('npc turn (KEY_NPC_FAST)', turn.source === 'llm' && turn.spokenText.length > 0, `source=${turn.source} keyVar=${turn.keyVar ?? '-'} model=${turn.model ?? '-'} action=${turn.action} mood=${turn.mood} chars=${turn.spokenText.length}${turn.note ? ` note=${turn.note}` : ''}${turn.source === 'llm' ? '' : lastMeta()}`);
  }
  // 6. One Layer 2 evaluator run (KEY_EVALUATOR -> KEY_2).
  {
    const now = Date.now();
    const leads = 'Account,Contact,Need,Budget,Potential\n[CLIENT_A],[PERSON_2],Posters + ads + simple cake website,[AMOUNT_1],High\n[CLIENT_B],[PERSON_4],Guest Wi-Fi + counter app,[AMOUNT_2],Medium\n[CLIENT_C],[PERSON_5],Delivery size check,[AMOUNT_3],Low';
    const card = await evaluateAttempt({
      cartridge,
      stateMap: { 'vfs:/Users/intern/crm/Leads.csv': leads, 'mail:replied:em_bakery': true, 'mail:sent_count': 1, 'presenter:completed': false },
      eventLog: [
        { ts: now - 60_000, event: 'sim:started' },
        { ts: now - 45_000, event: 'vfs:file_saved', stateKey: 'vfs:/Users/intern/crm/Leads.csv', value: leads },
        { ts: now - 30_000, event: 'mail:sent', stateKey: 'mail:sent_count', value: 1 },
        { ts: now - 29_000, event: 'mail:replied', stateKey: 'mail:replied:em_bakery', value: true, detail: { body: 'Thanks! I can offer posters, ads and a simple website within your budget, with at most 15% off. Can you visit Thursday?' } },
      ],
      transcript: '',
      dialogue: [
        { speaker: 'trainee', text: 'I replied to the bakery owner with next steps.' },
        { speaker: 'npc', text: 'Good. Keep the discount at fifteen percent or less.' },
      ],
      durationSec: 60,
    });
    record('evaluator (KEY_EVALUATOR)', card.layer2Source === 'llm', `layer2Source=${card.layer2Source} model=${card.model ?? '-'} overall=${card.overallScore} layer1=${card.layer1.deterministicScore}% verdict=${card.verdict}${card.layer2Source === 'llm' ? '' : lastMeta()}`);
  }

  // Model cache: KEY_1 served several generations but ListModels must have run once for it.
  const cacheOk = listModels.KEY_1 === 1 && listModels.KEY_2! <= 2;
  record('model cache (in-memory)', cacheOk, `KEY_1:fast=${getCachedModel('KEY_1', 'fast')} KEY_2:eval=${getCachedModel('KEY_2', 'eval')} KEY_2:fast=${getCachedModel('KEY_2', 'fast') ?? '-'} listModelsCalls KEY_1=${listModels.KEY_1} KEY_2=${listModels.KEY_2}`);

  setFetchForTests(null);
  const passed = results.filter((r) => r.pass).length;
  out(`verify:live ${passed === results.length ? 'PASS' : 'FAIL'} (${passed}/${results.length})`);
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((e) => {
  console.error(redactSecrets(`verify:live FAIL - ${(e as Error)?.message ?? e}`, secrets));
  process.exit(1);
});
