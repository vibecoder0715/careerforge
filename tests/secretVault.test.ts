import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryStore, setStore } from '../src/storage/store';
import { canonicalVar, deleteVaultSecret, failoverPartner, listSecretVarNames, MAX_CUSTOM_SLOTS, pinnedModel, resetKeypoolCacheForTests, resolveSecret, saveVaultSecret } from '../src/vault/secretVault';
import { clearModelCache, generateWithFailover, getCachedModel, setFetchForTests, DEFAULT_GEMINI_MODEL } from '../src/llm/gemini';
import { checkAssetIntegrity } from '../src/verifier/finalizeAndVerify';
import { redactSecrets } from '../src/shared/secretPatterns';
import { buildPrompt, finalizeReply } from '../src/shared/inobCore';
import { clearGlbChunkCacheForTests, fetchGeneratedAssetChunk, generateRealistic3dAsset, isAllowedDownloadUrl } from '../src/mcp/assetGen3d';
import { store } from '../src/storage/store';
import { ownedBy, UNKNOWN_ACCOUNT } from '../src/identity';

// Fake test keys only. They follow the real formats so the leak detectors are exercised.
const FAKE_KEY_1 = 'AQ.Ab8RN6Itestkeyone_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const FAKE_KEY_2 = 'AQ.Ab8RN6Itestkeytwo_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const FAKE_TTS = 'sk_0123456789abcdef0123456789abcdef0123456789abcdef';
const FAKE_BYOK = 'AIzaSyFAKEbyokKEY000000000000000000000';

type Call = { url: string; key: string | null };

function mockGemini(behaviour: (key: string, url: string) => number, calls: Call[]): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const key = headers.get('x-goog-api-key');
    calls.push({ url, key });
    if (headers.get('authorization')) throw new Error('Bearer auth must never be used for Gemini keys');
    if (url.includes('/models?')) {
      return new Response(JSON.stringify({ models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-helium', supportedGenerationMethods: ['generateContent'] }] }), { status: 200 });
    }
    const status = behaviour(key ?? '', url);
    if (status !== 200) return new Response('{"error":{"message":"quota"}}', { status });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true,"action":"wave","mood":"neutral"}' }] } }] }), { status: 200 });
  }) as typeof fetch;
}

beforeEach(() => {
  setStore(new MemoryStore());
  process.env.KEY_1 = FAKE_KEY_1;
  process.env.KEY_2 = FAKE_KEY_2;
  process.env.CAREERFORGE_ALLOW_KEYPOOL = '0';
  resetKeypoolCacheForTests();
  clearModelCache();
});
afterEach(() => {
  setFetchForTests(null);
  delete process.env.KEY_1;
  delete process.env.KEY_2;
  delete process.env.KEY_TTS_VOICE;
});

describe('secretVault — zero exposure', () => {
  it('list-secret-var-names returns ONLY { varName, provider, model, traits, configured }', async () => {
    process.env.KEY_TTS_VOICE = FAKE_TTS;
    await saveVaultSecret({ varName: 'KEY_3D_TRIPO', value: 'tsk_fake_tripo_key_1234567890' });
    await saveVaultSecret({ varName: 'KEY_CUSTOM_OPENAI', value: 'sk-proj-fakeopenaikey1234567890', provider: 'openai', traits: ['npc_dialogue'] });
    const res = await listSecretVarNames();
    for (const k of res.availableKeys) expect(Object.keys(k).sort()).toEqual(['configured', 'model', 'provider', 'traits', 'varName']);
    const names = res.availableKeys.map((k) => k.varName);
    expect(names).toEqual(expect.arrayContaining(['KEY_1', 'KEY_2', 'KEY_NPC_FAST', 'KEY_EVALUATOR', 'KEY_TTS_VOICE', 'KEY_3D_TRIPO', 'KEY_3D_MESHY', 'KEY_CUSTOM_OPENAI']));
    const json = JSON.stringify(res);
    for (const secret of [FAKE_KEY_1, FAKE_KEY_2, FAKE_TTS, 'tsk_fake_tripo_key_1234567890', 'sk-proj-fakeopenaikey1234567890']) expect(json).not.toContain(secret);
    expect(json).not.toMatch(/AQ\.|AIza|sk-|sk_|Bearer/);
    const byName = Object.fromEntries(res.availableKeys.map((k) => [k.varName, k]));
    expect(byName.KEY_1).toMatchObject({ provider: 'gemini', traits: ['npc_dialogue', 'low_latency'], configured: true });
    expect(byName.KEY_2).toMatchObject({ provider: 'gemini', traits: ['rubric_grading', 'transcript_eval', 'failover'], configured: true });
    expect(byName.KEY_NPC_FAST.configured).toBe(true);
    expect(byName.KEY_EVALUATOR.configured).toBe(true);
    expect(byName.KEY_3D_MESHY.configured).toBe(false);
  });

  it('never leaks values under adversarial variable names or inputs', async () => {
    await expect(saveVaultSecret({ varName: 'bad name; drop', value: FAKE_BYOK })).rejects.toThrow();
    await expect(saveVaultSecret({ varName: 'KEY_X', value: 'short' })).rejects.toThrow();
    const saved = await saveVaultSecret({ varName: 'KEY_NPC_FAST', value: FAKE_BYOK });
    expect(JSON.stringify(saved)).not.toContain(FAKE_BYOK);
    const res = await listSecretVarNames();
    expect(JSON.stringify(res)).not.toContain(FAKE_BYOK);
    expect(await resolveSecret('../../etc/passwd')).toBeNull();
  });

  it('resolves in order: KVS BYOK override > Forge env var > keypool, with KEY_NPC_FAST -> KEY_1 and KEY_EVALUATOR -> KEY_2', async () => {
    expect(canonicalVar('KEY_NPC_FAST')).toBe('KEY_1');
    expect(canonicalVar('KEY_EVALUATOR')).toBe('KEY_2');
    expect(failoverPartner('KEY_NPC_FAST')).toBe('KEY_2');
    expect(failoverPartner('KEY_EVALUATOR')).toBe('KEY_1');
    expect(await resolveSecret('KEY_NPC_FAST')).toMatchObject({ resolvedVar: 'KEY_1', source: 'env' });
    await saveVaultSecret({ varName: 'KEY_NPC_FAST', value: FAKE_BYOK });
    // Saved under the canonical name so KEY_2's failover partner (KEY_1) sees the BYOK value too.
    expect(await resolveSecret('KEY_NPC_FAST')).toMatchObject({ resolvedVar: 'KEY_1', source: 'kvs' });
    expect(await resolveSecret('KEY_1')).toMatchObject({ resolvedVar: 'KEY_1', source: 'kvs' });
    await deleteVaultSecret('KEY_NPC_FAST');
    expect(await resolveSecret('KEY_NPC_FAST')).toMatchObject({ source: 'env' });
    delete process.env.KEY_1;
    expect(await resolveSecret('KEY_1')).toBeNull();
  });
});

describe('Gemini key-pool failover KEY_1 <-> KEY_2', () => {
  it.each([429, 503])('retries once with KEY_2 when KEY_1 gets HTTP %i', async (status) => {
    const calls: Call[] = [];
    setFetchForTests(mockGemini((key) => (key === FAKE_KEY_1 ? status : 200), calls));
    const res = await generateWithFailover({ secretRef: 'KEY_NPC_FAST', prompt: 'ping', json: true });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.failedOver).toBe(true);
    expect(res.keyVar).toBe('KEY_2');
    expect(res.attempts.map((a) => `${a.keyVar}:${a.status}`)).toEqual([`KEY_1:${status}`, 'KEY_2:200']);
    expect(calls.every((c) => c.key === FAKE_KEY_1 || c.key === FAKE_KEY_2)).toBe(true);
    expect(JSON.stringify(res)).not.toMatch(/AQ\./);
  });

  it('fails over from KEY_2 to KEY_1 (vice versa) and degrades cleanly when both are limited', async () => {
    const calls: Call[] = [];
    setFetchForTests(mockGemini((key) => (key === FAKE_KEY_2 ? 429 : 200), calls));
    const ok = await generateWithFailover({ secretRef: 'KEY_EVALUATOR', purpose: 'eval', prompt: 'grade' });
    expect(ok.ok && ok.keyVar === 'KEY_1' && ok.failedOver).toBe(true);
    setFetchForTests(mockGemini(() => 503, []));
    clearModelCache();
    const down = await generateWithFailover({ secretRef: 'KEY_NPC_FAST', prompt: 'ping' });
    expect(down.ok).toBe(false);
    if (!down.ok) {
      expect(down.attempts.map((a) => a.status)).toEqual([503, 503]);
      expect(JSON.stringify(down)).not.toMatch(/AQ\.|testkey/);
    }
  });

  it('does not fail over on non-retryable errors (401) and uses only the x-goog-api-key header', async () => {
    const calls: Call[] = [];
    setFetchForTests(mockGemini((key) => (key === FAKE_KEY_1 ? 401 : 200), calls));
    const res = await generateWithFailover({ secretRef: 'KEY_1', prompt: 'ping' });
    expect(res.ok).toBe(false);
    expect(calls.filter((c) => c.url.includes(':generateContent')).length).toBe(1);
    expect(calls.every((c) => !c.url.includes(FAKE_KEY_1) && !c.url.includes('key='))).toBe(true);
  });

  it('caches the selected model per key so chat turns skip the /models lookup', async () => {
    const calls: Call[] = [];
    setFetchForTests(mockGemini(() => 200, calls));
    await generateWithFailover({ secretRef: 'KEY_NPC_FAST', prompt: 'one' });
    await generateWithFailover({ secretRef: 'KEY_NPC_FAST', prompt: 'two' });
    await generateWithFailover({ secretRef: 'KEY_NPC_FAST', prompt: 'three' });
    expect(calls.filter((c) => c.url.includes('/models?')).length).toBe(1);
    expect(getCachedModel('KEY_1')).toBe('gemini-3.5-flash-lite');
    clearModelCache();
    setFetchForTests((async (input: string | URL | Request) => (String(input).includes('/models?') ? new Response('nope', { status: 500 }) : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hi' }] } }] })))) as typeof fetch);
    const res = await generateWithFailover({ secretRef: 'KEY_1', prompt: 'x' });
    expect(res.ok && res.model).toBe(DEFAULT_GEMINI_MODEL);
  });
});

describe('Gate 2 hard secret-leak reject', () => {
  it.each([
    ['AQ. Google auth key', 'AQ.Ab8RN6Ixxxxxxxxxxxxxxxxxxxxxxxxxxxx'],
    ['AIza Google API key', 'AIzaSyD3xxxxxxxxxxxxxxxxxxxxxxxxxxxxx'],
    ['sk- OpenAI-style key', 'sk-proj-xxxxxxxxxxxxxxxxxxxx'],
    ['Bearer token', 'Bearer eyJhbGciOiJIUzI1NiJ9xxxxxxxx'],
    ['credentialed DB URI', 'postgres://admin:S3cr3tPass@db.internal:5432/prod'],
  ])('rejects a cartridge containing a raw %s', async (_label, secret) => {
    const errors = await checkAssetIntegrity({ world: { roomGlbId: 'finance_office_v1', activePropIds: [], screenMountPropId: 'x' }, inobCharacters: [{ secretRef: 'KEY_NPC_FAST', systemPrompt: `use ${secret}` }], evaluatorConfig: { secretRef: 'KEY_EVALUATOR' } });
    const hit = errors.find((e) => e.code === 'RAW_SECRET_DETECTED');
    expect(hit?.path).toBe('inobCharacters[0].systemPrompt');
    expect(JSON.stringify(errors)).not.toContain(secret);
  });

  it('redacts secrets from any log or error text', () => {
    expect(redactSecrets(`key=${FAKE_KEY_1} and Bearer abcdefghijklmnop`)).toBe('key=[REDACTED_SECRET] and [REDACTED_SECRET]');
  });
});

describe('INOB reply pipeline', () => {
  it('strips <think>, validates tags and sanitizes speech', () => {
    const r = finalizeReply('<think>secret plan</think>[action:nod][face:supportive] **Great** job, [PERSON_1]! Check https://x.y 🙂. Third. Fourth sentence.');
    expect(r.action).toBe('nod');
    expect(r.face).toBe('supportive');
    expect(r.speech).toBe('Great job, [PERSON_1]! Check the link. Third.');
    expect(r.speech).not.toContain('secret plan');
  });

  it('buildPrompt preserves rich personas up to 2400 chars and includes plain-speech and privacy rules', () => {
    const longPersona = 'Practical engineering lead with high safety standards. '.repeat(25).trim();
    expect(longPersona.length).toBeGreaterThan(1000);
    const msgs = buildPrompt({ name: '[PERSON_1]', persona: longPersona, history: [], contextLines: ['Board status: ENG-501=In Progress'], userText: 'What next?' });
    const sys = msgs[0]!.content;
    expect(sys).toContain(longPersona.slice(0, 1200));
    expect(sys).toContain('private desktop files');
    expect(sys).toContain('1 to 3 short spoken sentences');
  });

  it('preserves trailing sentence punctuation when replacing URLs in speech', () => {
    const r = finalizeReply('Open https://example.com/brief. Then review www.example.org/docs! Done.');
    expect(r.speech).toBe('Open the link. Then review the link! Done.');
  });
});

describe('Security guards — 3D download host allowlist & fail-closed ownership', () => {
  it('allows only HTTPS Tripo/Meshy manifest hosts and blocks SSRF/HTTP/credentials', () => {
    expect(isAllowedDownloadUrl('https://cdn.tripo3d.ai/models/a.glb', 'tripo')).toBe(true);
    expect(isAllowedDownloadUrl('https://tripo-data.rg1.data.tripo3d.com/x.glb', 'tripo')).toBe(true);
    expect(isAllowedDownloadUrl('https://assets.meshy.ai/models/b.glb', 'meshy')).toBe(true);
    expect(isAllowedDownloadUrl('http://assets.meshy.ai/models/b.glb', 'meshy')).toBe(false);
    expect(isAllowedDownloadUrl('https://169.254.169.254/latest/meta-data/', 'tripo')).toBe(false);
    expect(isAllowedDownloadUrl('https://evil.example.com/x.glb', 'tripo')).toBe(false);
    expect(isAllowedDownloadUrl('https://user:pass@assets.meshy.ai/models/b.glb', 'meshy')).toBe(false);
    expect(isAllowedDownloadUrl('https://assets.meshy.ai/models/b.glb', 'tripo')).toBe(false);
  });

  it('ownedBy fails closed when ownerAccountId is missing or caller is unknown', () => {
    expect(ownedBy({ ownerAccountId: 'acct-1' }, 'acct-1')).toBe(true);
    expect(ownedBy({ ownerAccountId: 'acct-1' }, 'acct-2')).toBe(false);
    expect(ownedBy({}, 'acct-1')).toBe(false);
    expect(ownedBy(null, 'acct-1')).toBe(false);
    expect(ownedBy({ ownerAccountId: UNKNOWN_ACCOUNT }, UNKNOWN_ACCOUNT)).toBe(false);
  });
});

describe('Iteration 5 regressions — LLM 5xx failover, Vault provider reset/cap, 3D cache & validation', () => {
  it('fails over on HTTP 500/502/504/529 and demotes timed-out models on subsequent calls', async () => {
    for (const status of [500, 502, 504, 529]) {
      clearModelCache();
      const calls: Call[] = [];
      setFetchForTests(mockGemini((key) => (key === FAKE_KEY_1 ? status : 200), calls));
      const res = await generateWithFailover({ secretRef: 'KEY_NPC_FAST', prompt: 'ping' });
      expect(res.ok && res.failedOver && res.keyVar === 'KEY_2').toBe(true);
    }
    clearModelCache();
    const seenModels: string[] = [];
    setFetchForTests((async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/models?')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
          { status: 200 },
        );
      }
      const m = /models\/([^:]+):generateContent/.exec(url)?.[1] ?? '';
      seenModels.push(m);
      if (m === 'gemini-3.6-flash') {
        const err = new Error('timed out');
        err.name = 'TimeoutError';
        throw err;
      }
      void init;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), { status: 200 });
    }) as typeof fetch);
    const r1 = await generateWithFailover({ secretRef: 'KEY_1', prompt: 'p1', timeoutMs: 2000 });
    expect(r1).toMatchObject({ ok: true, keyVar: 'KEY_2', model: 'gemini-3.8-flash' });
    await saveVaultSecret({ varName: 'KEY_GEMINI_EXTRA', value: FAKE_BYOK, provider: 'gemini' });
    const r2 = await generateWithFailover({ secretRef: 'KEY_GEMINI_EXTRA', prompt: 'p2', timeoutMs: 2000 });
    expect(r2).toMatchObject({ ok: true, model: 'gemini-3.8-flash' });
    expect(seenModels).toEqual(['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.8-flash']);
  });

  it('clears stale pinned model on custom provider switch and enforces MAX_CUSTOM_SLOTS', async () => {
    await saveVaultSecret({ varName: 'KEY_CUSTOM_A', value: 'sk-proj-fakeopenaikey1234567890', provider: 'openai', model: 'gpt-6-luna' });
    expect(await pinnedModel('KEY_CUSTOM_A')).toBe('gpt-6-luna');
    await saveVaultSecret({ varName: 'KEY_CUSTOM_A', value: 'AIzaSyFAKEbyokKEY000000000000000000000', provider: 'gemini' });
    expect(await pinnedModel('KEY_CUSTOM_A')).toBeUndefined();

    for (let i = 1; i < MAX_CUSTOM_SLOTS; i++) {
      await saveVaultSecret({ varName: `KEY_EXTRA_${i}`, value: 'AIzaSyFAKEbyokKEY000000000000000000000', provider: 'gemini' });
    }
    await expect(saveVaultSecret({ varName: 'KEY_OVER_LIMIT', value: 'AIzaSyFAKEbyokKEY000000000000000000000', provider: 'gemini' })).rejects.toThrow(/limit/);
  });

  it('rejects empty 3D prompts, caches fetched GLB across chunks, and catches download network errors', async () => {
    clearGlbChunkCacheForTests();
    await saveVaultSecret({ varName: 'KEY_3D_TRIPO', value: 'tsk_fake_tripo_key_1234567890' });
    const bad = await generateRealistic3dAsset({ prompt: '  ', secretRef: 'KEY_3D_TRIPO', category: 'prop' });
    expect(bad.status).toBe('INVALID_PROMPT');

    const glbBytes = Buffer.alloc(3_100_000, 0x41);
    await store().set('gen3d:registry', [
      {
        assetId: 'gen_1',
        glbModelId: 'gen_prop_cached',
        category: 'prop',
        provider: 'tripo',
        secretRef: 'KEY_3D_TRIPO',
        status: 'READY',
        taskId: 't_1',
        promptAlias: 'desk',
        remoteUrl: 'https://cdn.tripo3d.ai/models/test.glb',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ]);
    let downloads = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      downloads++;
      return new Response(glbBytes, { status: 200, headers: { 'content-length': String(glbBytes.length) } });
    }) as typeof fetch;
    try {
      const c0 = await fetchGeneratedAssetChunk('gen_prop_cached', 0);
      const c1 = await fetchGeneratedAssetChunk('gen_prop_cached', 1);
      expect('base64' in c0 && c0.chunks === 2).toBe(true);
      expect('base64' in c1 && c1.chunks === 2).toBe(true);
      expect(downloads).toBe(1);

      clearGlbChunkCacheForTests();
      globalThis.fetch = (async () => {
        throw new Error('ECONNRESET');
      }) as typeof fetch;
      const errRes = await fetchGeneratedAssetChunk('gen_prop_cached', 0);
      expect('error' in errRes && errRes.error).toContain('Download failed');
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
