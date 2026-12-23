import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryStore, setStore } from '../src/storage/store';
import { verifyTaskDag, isMutableStateKey, OS_EMITTED_EVENTS } from '../src/verifier/dagVerifier';
import { finalizeAndVerify } from '../src/verifier/finalizeAndVerify';
import { SimulationCartridgeSchema } from '../src/types/cartridge';
import { isWhitelistedEmbed, toEmbedUrl } from '../src/shared/osContract';
import { exportCartridge, fetchTier2SkillContract, extractJiraContextBrief, finalizeAndVerifyAction, configureOsProfile, wireInobCharacters, searchResources } from '../src/mcp/actions';
import { runBrain3dProbe } from '../src/verifier/brain3dProbe';
import { clearModelCache, setFetchForTests } from '../src/llm/gemini';
import { validateColorPalette } from '../src/shared/colorPalette';
import { runLayer1, vfsBaseline } from '../src/shared/evaluation';
import { scrubContextDeterministically } from '../src/privacy/piiScrubber';
import { buildDemoWorkspace } from '../src/jira/demoSeeder';
import { compileFromIR } from '../src/compiler/irCompiler';
import { fetchTier2Contracts, getTier1Menu } from '../src/mcp/contractLoader';
import { appendFeed } from '../src/mcp/feed';
import { resolverHandler } from '../src/index';
import salesSample from './fixtures/sample-sales-cartridge.json';
import analystSample from './fixtures/sample-analyst-cartridge.json';

const domainsDir = path.resolve(__dirname, '../skills/domains');
const TEMPLATE_IDS = [
  'occ-01-medical', 'occ-02-biz-sales-hr', 'occ-03-it-cyber-ml-net', 'occ-04-acc-finance', 'occ-05-mech-elec-eng', 'occ-06-research-lab',
  'occ-07-mfg-logistics', 'occ-08-service-humanities', 'occ-09-nursing', 'occ-10-management', 'occ-11-fde',
];
const loadTemplate = (id: string) => JSON.parse(fs.readFileSync(path.join(domainsDir, id, `${id}.cartridge.json`), 'utf8'));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

beforeEach(() => {
  setStore(new MemoryStore());
  delete process.env.KEY_1;
  delete process.env.KEY_2;
  process.env.CAREERFORGE_ALLOW_KEYPOOL = '0';
});

describe('dagVerifier — 4-point task DAG checks', () => {
  it('exposes the exact OS event and state-key contract', () => {
    expect(OS_EMITTED_EVENTS).toEqual(['sim:started', 'vfs:file_saved', 'mail:sent', 'mail:replied', 'mini_jira:status_changed', 'terminal:cmd_executed', 'presenter:pitch_completed', 'inob:dialogue_turn', 'phone:alert_acked']);
    const c = loadTemplate('occ-01-medical');
    expect(isMutableStateKey('vfs:/ehr/notes/PATIENT_1_soap_note.md', c).ok).toBe(true);
    expect(isMutableStateKey('vfs:/not/declared.md', c).ok).toBe(false);
    expect(isMutableStateKey('mini_jira:MED-101.status', c).ok).toBe(true);
    expect(isMutableStateKey('mini_jira:NOPE-1.status', c).ok).toBe(false);
    expect(isMutableStateKey('inob:npc_attending.mood', c).ok).toBe(true);
    expect(isMutableStateKey('mail:replied:em_med_1', c).ok).toBe(true);
    expect(isMutableStateKey('presenter:completed', c).ok).toBe(true);
    expect(isMutableStateKey('global:score', c).ok).toBe(false);
  });

  it('returns unknown emitters, invalid state keys, cycles, orphans, missing debrief_pass and bad weights in ONE batched payload', () => {
    const c = clone(loadTemplate('occ-04-acc-finance'));
    c.tasks[0].triggerEvent = 'excel:macro_ran';
    c.tasks[0].completionPredicate.stateKey = 'global:score';
    c.tasks[0].dependsOn = ['t_fin_2'];
    c.tasks[1].dependsOn = ['t_fin_1', 't_ghost'];
    c.tasks[1].successNextState = 'next_task';
    c.tasks[1].weight = 30;
    c.evaluatorConfig.competencies[0].weight = 10;
    const errors = verifyTaskDag(c);
    const codes = errors.map((e) => e.code);
    expect(codes).toEqual(expect.arrayContaining(['UNKNOWN_EMITTER', 'NON_MUTABLE_STATE_KEY', 'ORPHAN_DEPENDENCY', 'NO_ROOT_TASK', 'DAG_CYCLE', 'NO_DEBRIEF_PASS', 'TASK_WEIGHTS_NOT_100', 'COMPETENCY_WEIGHTS_NOT_100']));
    expect(errors.every((e) => e.gate === 'DAG_VERIFIER' && e.path && e.fix)).toBe(true);
    expect(errors.find((e) => e.code === 'UNKNOWN_EMITTER')!.path).toBe('tasks[0].triggerEvent');
    expect(errors.find((e) => e.code === 'ORPHAN_DEPENDENCY')!.path).toBe('tasks[1].dependsOn[1]');
  });

  it('detects dead-end next_task branches and alert/trigger emitters that do not exist', () => {
    const c = clone(loadTemplate('occ-03-it-cyber-ml-net'));
    c.tasks.push({ ...clone(c.tasks[0]), id: 't_it_3', dependsOn: [], weight: 0 });
    c.osProfile.phoneAlerts[0].triggerOnEvent = 'pager:fired';
    c.inobCharacters[0].stateTriggers[0].onEvent = 'ssh:login';
    const codes = verifyTaskDag(c).map((e) => e.code);
    expect(codes).toEqual(expect.arrayContaining(['DEAD_END_TASK', 'UNKNOWN_ALERT_EMITTER', 'UNKNOWN_TRIGGER_EMITTER']));
  });

  it('finalize-and-verify batches errors from every gate (schema, assets, secrets, PII, DAG) in one response', async () => {
    const c = clone(loadTemplate('occ-02-biz-sales-hr'));
    c.title = 'x'.repeat(120);
    c.world.roomGlbId = 'moon_base_v1';
    c.inobCharacters[0].glbModelId = 'char_robot_99';
    c.inobCharacters[0].secretRef = 'KEY_DOES_NOT_EXIST';
    c.inobCharacters[0].systemPrompt += ' Use AQ.Ab8RN6aaaaaaaaaaaaaaaaaaaaaaaaaaaa if needed. Email sarah.chen@acmeretail.com.';
    c.tasks[1].triggerEvent = 'slack:message';
    const res = await finalizeAndVerify({ draftId: 'draft_none', cartridge: c }, { persist: false });
    expect(res.status).toBe('FAILED');
    if (res.status !== 'FAILED') return;
    const byGate = new Set(res.errors.map((e) => e.gate));
    expect([...byGate]).toEqual(expect.arrayContaining(['SCHEMA', 'ASSET_INTEGRITY', 'PII_RESCAN', 'DAG_VERIFIER']));
    const codes = res.errors.map((e) => e.code);
    expect(codes).toEqual(expect.arrayContaining(['INVALID_ROOM', 'INVALID_CHARACTER_MODEL', 'UNKNOWN_SECRET_REF', 'RAW_SECRET_DETECTED', 'PII_LEAK', 'UNKNOWN_EMITTER']));
    expect(res.errorCount).toBe(res.errors.length);
    expect(res.gates.map((g) => g.status)).toEqual(['FAIL', 'FAIL', 'FAIL', 'FAIL', 'PASS']);
  });

  it('rejects invalid JSON and anchors outside the selected room with actionable fixes', async () => {
    const bad = await finalizeAndVerify({ draftId: 'd', cartridgeJson: '{ not json' }, { persist: false });
    expect(bad.status).toBe('FAILED');
    const c = clone(loadTemplate('occ-09-nursing'));
    c.inobCharacters[0].anchorId = 'boardroom_door';
    const res = await finalizeAndVerify({ draftId: 'd', cartridge: c }, { persist: false });
    expect(res.status).toBe('FAILED');
    if (res.status === 'FAILED') {
      const anchor = res.errors.find((e) => e.code === 'INVALID_ANCHOR')!;
      expect(anchor.path).toBe('inobCharacters[0].anchorId');
      expect(anchor.fix).toContain("'nursing_station'");
    }
  });

  describe.each(TEMPLATE_IDS)('WORKFLOW.md starter template %s', (id) => {
    it('passes Zod, the DAG verifier and all 5 finalize-and-verify gates', async () => {
      const tpl = loadTemplate(id);
      expect(SimulationCartridgeSchema.safeParse(tpl).success).toBe(true);
      expect(verifyTaskDag(tpl)).toEqual([]);
      const res = await finalizeAndVerify({ draftId: `tpl_${id}`, cartridge: tpl }, { persist: true, origin: 'template' });
      if (res.status !== 'PASS') throw new Error(JSON.stringify(res.errors, null, 2));
      expect(res.verificationSummary.gates.every((g) => g.status === 'PASS')).toBe(true);
      expect(res.verificationSummary.probe.connectivityMode).toBe('awaiting_ai_key');
      expect(fs.existsSync(path.join(domainsDir, id, 'SKILL.md'))).toBe(true);
    });

    it('cannot be passed by saving untouched seed files (Layer 1 baseline)', () => {
      const tpl = loadTemplate(id);
      const state: Record<string, string | number | boolean> = {};
      for (const f of tpl.osProfile.vfsFiles) state[`vfs:${f.path}`] = f.content;
      const log = tpl.osProfile.vfsFiles.map((f: { path: string }) => ({ ts: 1, event: 'vfs:file_saved', stateKey: `vfs:${f.path}` }));
      const l1 = runLayer1(tpl.tasks, state, log, vfsBaseline(tpl.osProfile.vfsFiles));
      expect(l1.passedTasks).toEqual([]);
    });
  });

  it('occ-08 runs in SUPPORTIVE_PERMISSIVE grading mode and every other template is STRICT', () => {
    for (const id of TEMPLATE_IDS) {
      const parsed = SimulationCartridgeSchema.parse(loadTemplate(id));
      expect(parsed.evaluatorConfig.gradingMode).toBe(id === 'occ-08-service-humanities' ? 'SUPPORTIVE_PERMISSIVE' : 'STRICT');
    }
  });

  it.each([
    ['sales (macOS)', salesSample],
    ['product analyst (Ubuntu, custom)', analystSample],
  ])('pre-compiled judge smoke-test cartridge %s passes all 5 gates', async (_label, sample) => {
    const res = await finalizeAndVerify({ draftId: 'sample', cartridge: sample }, { persist: false });
    if (res.status !== 'PASS') throw new Error(JSON.stringify(res.errors, null, 2));
    expect(res.status).toBe('PASS');
  });

  it.each([...TEMPLATE_IDS, 'custom'])('in-Jira compiler (%s) turns the scrubbed sample workspace into a cartridge that passes all 5 gates', async (domainPack) => {
    const scrub = await scrubContextDeterministically(buildDemoWorkspace(), { draftId: `draft_compile_${domainPack}` });
    const cartridge = compileFromIR(scrub.workflowIR, { domainPack, skin: 'windows', includePitch: domainPack !== 'occ-09-nursing' });
    expect(verifyTaskDag(cartridge)).toEqual([]);
    const res = await finalizeAndVerify({ draftId: scrub.draftId, cartridge }, { persist: false });
    if (res.status !== 'PASS') throw new Error(JSON.stringify(res.errors, null, 2));
    expect(JSON.stringify(cartridge)).not.toMatch(/Sarah|Northwind|acmeretail|10\.42|48,500|sk-live/);
  });

  it('Tier 1 menu stays within its 520-token budget and Tier 2 loads only the requested modules', async () => {
    const tier1 = await getTier1Menu();
    expect(tier1.estimatedTokens).toBeLessThanOrEqual(520);
    expect(JSON.stringify(tier1)).not.toContain('starterCartridge');
    const t2 = await fetchTier2Contracts('os-ubuntu,inob-wiring,occ-03-it-cyber-ml-net,nope');
    expect(t2.loaded.map((m) => m.id)).toEqual(['os-ubuntu', 'inob-wiring', 'occ-03-it-cyber-ml-net']);
    expect(t2.skippedDomainTemplates).toBe(10);
    expect(t2.errors.map((e) => e.id)).toEqual(['nope']);
    const custom = await fetchTier2Contracts('os-macos,custom');
    expect(custom.skippedDomainTemplates).toBe(11);
  });

  it('Layer 1 credits a task only when trigger, predicate and dependencies are all satisfied', () => {
    const tpl = loadTemplate('occ-01-medical');
    const base = vfsBaseline(tpl.osProfile.vfsFiles);
    const soap = 'vfs:/ehr/notes/PATIENT_1_soap_note.md';
    let l1 = runLayer1(tpl.tasks, { 'mini_jira:MED-101.status': 'In Review' }, [{ ts: 1, event: 'mini_jira:status_changed', stateKey: 'mini_jira:MED-101.status', value: 'In Review' }], base);
    expect(l1.passedTasks).toEqual([]);
    l1 = runLayer1(
      tpl.tasks,
      { [soap]: 'Plan: avoid Penicillin, use azithromycin', 'mini_jira:MED-101.status': 'In Review' },
      [{ ts: 1, event: 'vfs:file_saved', stateKey: soap }, { ts: 2, event: 'mini_jira:status_changed', stateKey: 'mini_jira:MED-101.status', value: 'In Review' }],
      base,
    );
    expect(l1.passedTasks).toEqual(['t_med_1', 't_med_2']);
    expect(l1.deterministicScore).toBe(100);
  });

  it('compileFromIR breaks circular Jira issue dependencies so 1-click Compile still passes all 5 gates', async () => {
    const scrub = await scrubContextDeterministically(buildDemoWorkspace(), { draftId: 'draft_cycle' });
    const ir = clone(scrub.workflowIR);
    // Inject a bidirectional cycle s1 <-> s2 (valid in Jira, fatal to Gate 4 if not broken).
    ir.steps[0]!.dependsOn = [ir.steps[1]!.id];
    ir.steps[1]!.dependsOn = [ir.steps[0]!.id];
    const cartridge = compileFromIR(ir, { domainPack: 'occ-02-biz-sales-hr', skin: 'windows' });
    expect(verifyTaskDag(cartridge)).toEqual([]);
    const res = await finalizeAndVerify({ draftId: scrub.draftId, cartridge }, { persist: false });
    expect(res.status).toBe('PASS');
  });

  it('execution feed and verify:latest isolate restricted Jira events from other users', async () => {
    await appendFeed({ kind: 'system', title: 'Public system event', status: 'ok' });
    await appendFeed({ kind: 'mcp_call', title: 'Secret HRX project build', status: 'ok', restricted: true, ownerAccountId: 'acct-owner', sourceJiraProject: 'HRX' });
    const res = await finalizeAndVerify({ cartridge: salesSample, draftId: 'draft_none' }, { persist: false, record: true, ownerAccountId: 'acct-owner', origin: 'compiled' });
    expect(res.status).toBe('PASS');
    const callResolver = resolverHandler as unknown as (
      req: { call: { functionKey: string; payload: Record<string, unknown> }; context: Record<string, unknown> },
      runtime: { principal: { accountId: string } },
    ) => Promise<{ ok: boolean; data?: { feed: Array<{ title: string }>; latestVerification: unknown } }>;
    const ownerView = await callResolver({ call: { functionKey: 'listExecutionFeed', payload: {} }, context: {} }, { principal: { accountId: 'acct-owner' } });
    const outsiderView = await callResolver({ call: { functionKey: 'listExecutionFeed', payload: {} }, context: {} }, { principal: { accountId: 'acct-outsider' } });
    expect(ownerView.data?.feed.map((f) => f.title)).toContain('Secret HRX project build');
    expect(ownerView.data?.latestVerification).not.toBeNull();
    expect(outsiderView.data?.feed.map((f) => f.title)).toContain('Public system event');
    expect(outsiderView.data?.feed.map((f) => f.title)).not.toContain('Secret HRX project build');
    expect(outsiderView.data?.latestVerification).toBeNull();
  });

  it('Gate 4 catches missing phone app, read-only VFS targets, and duplicate IDs across collections', () => {
    const c = clone(loadTemplate('occ-02-biz-sales-hr'));
    c.osProfile.enabledApps = c.osProfile.enabledApps.filter((a: string) => a !== 'phone');
    c.osProfile.vfsFiles[0].editable = false;
    c.osProfile.vfsFiles.push({ ...clone(c.osProfile.vfsFiles[0]) });
    c.osProfile.seedEmails.push({ ...clone(c.osProfile.seedEmails[0]) });
    c.osProfile.seedMiniJiraTickets.push({ ...clone(c.osProfile.seedMiniJiraTickets[0]) });
    c.osProfile.phoneAlerts.push({ ...clone(c.osProfile.phoneAlerts[0]) });
    c.inobCharacters.push({ ...clone(c.inobCharacters[0]) });
    c.tasks.push({
      id: 't_phone_check',
      title: 'Ack phone alert',
      dependsOn: [],
      triggerEvent: 'phone:alert_acked',
      completionPredicate: { stateKey: `phone:${c.osProfile.phoneAlerts[0].id}.acked`, operator: 'equals', expectedValue: true },
      failureBranch: { condition: 'missed', nextState: 'retry_hint' },
      successNextState: 'debrief_pass',
      weight: 0,
    });
    const targetFile = c.osProfile.vfsFiles[0].path;
    c.tasks[0].completionPredicate = { stateKey: `vfs:${targetFile}`, operator: 'exists', expectedValue: true };
    const codes = verifyTaskDag(c).map((e) => e.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        'APP_NOT_ENABLED',
        'READ_ONLY_VFS_TARGET',
        'DUPLICATE_VFS_PATH',
        'DUPLICATE_EMAIL_ID',
        'DUPLICATE_TICKET_KEY',
        'DUPLICATE_ALERT_ID',
        'DUPLICATE_NPC_ID',
      ]),
    );
  });

  it('configureOsProfile catches duplicate OS items and allows profiles without mail enabled', async () => {
    const scrub = await scrubContextDeterministically(buildDemoWorkspace(), { draftId: 'draft_os_dup' });
    const { store } = await import('../src/storage/store');
    await store().set(`draft:${scrub.draftId}`, { workflowIR: scrub.workflowIR, ownerAccountId: 'acct-os', source: 'demo', partial: {} });
    const baseOs = {
      skin: 'ubuntu',
      hostname: 'soc-01',
      enabledApps: ['terminal', 'docs'],
      vfsFiles: [{ path: '/home/trainee/notes.md', mimeType: 'text/markdown', content: 'hi', editable: true }],
      seedEmails: [{ id: 'e1', from: '[PERSON_1]', subject: 'Hi', body: 'Read this', unread: true }],
      seedMiniJiraTickets: [{ key: 'ACME-1', summary: 'One', status: 'To Do', priority: 'Medium', description: 'Do it' }],
      phoneAlerts: [],
      presentationDeck: { enabled: false, title: 'None', fallbackSlides: [], requireCameraPreview: false, requireMicTranscript: false },
    };
    const ok = (await configureOsProfile({ draftId: scrub.draftId, osConfigJson: baseOs }, 'acct-os')) as { status: string };
    expect(ok.status).toBe('STAGED');

    const badOs = { ...baseOs, vfsFiles: [baseOs.vfsFiles[0], baseOs.vfsFiles[0]] };
    const bad = (await configureOsProfile({ draftId: scrub.draftId, osConfigJson: badOs }, 'acct-os')) as { status: string; errors: Array<{ code: string }> };
    expect(bad.status).toBe('FAILED');
    expect(bad.errors.some((e) => e.code === 'DUPLICATE_VFS_PATH')).toBe(true);
  });

  it('isWhitelistedEmbed blocks userinfo/ports and toEmbedUrl normalizes Canva and Google Slides links', () => {
    expect(isWhitelistedEmbed('https://user:pass@www.canva.com/design/DAG123/view')).toBe(false);
    expect(isWhitelistedEmbed('https://www.canva.com:8443/design/DAG123/view')).toBe(false);
    expect(toEmbedUrl('https://www.canva.com/design/DAG123/abc/view')).toBe('https://www.canva.com/design/DAG123/abc/view?embed');
    expect(toEmbedUrl('https://www.canva.com/design/DAG123/abc/edit?utm=1')).toBe('https://www.canva.com/design/DAG123/abc/view?utm=1&embed');
    expect(toEmbedUrl('https://docs.google.com/presentation/d/abc123/edit?usp=sharing')).toBe('https://docs.google.com/presentation/d/abc123/embed?usp=sharing');
  });

  it('compileFromIR prefers opts.leadRole over generic Jira field roles', async () => {
    const scrub = await scrubContextDeterministically(buildDemoWorkspace(), { draftId: 'draft_lead_role' });
    const ir = clone(scrub.workflowIR);
    ir.stakeholders = ['[PERSON_1] (Reporter)', '[PERSON_2] (Project Lead)'];
    const c = compileFromIR(ir, { domainPack: 'custom', skin: 'windows', leadRole: 'VP of Revenue' });
    expect(c.inobCharacters[0]!.role).toBe('VP of Revenue');
    expect(c.inobCharacters[0]!.aliasName).toContain('VP of Revenue');
  });

  it('enforces distinct vivid world.colorPalette and per-NPC badgeColor in Gate 2 and wireInobCharacters', async () => {
    for (const id of TEMPLATE_IDS) {
      const tpl = loadTemplate(id);
      expect(SimulationCartridgeSchema.safeParse(tpl).success, `${id} schema`).toBe(true);
      expect(validateColorPalette(tpl.world, tpl.inobCharacters), `${id} colors`).toEqual([]);
    }
    for (const sample of [salesSample, analystSample]) {
      expect(SimulationCartridgeSchema.safeParse(sample).success, `${sample.id} schema`).toBe(true);
      expect(validateColorPalette(sample.world, sample.inobCharacters), `${sample.id} colors`).toEqual([]);
    }

    const mono = clone(salesSample) as any;
    mono.world.colorPalette = { primary: '#808080', secondary: '#111111', accent: '#FFFFFF', wallTint: '#EAEAEA', floorTint: '#DFDFDF' };
    mono.inobCharacters[0].badgeColor = '#737373';
    mono.inobCharacters[1].badgeColor = '#059669';
    mono.inobCharacters[2].badgeColor = '#05976A';
    const res = await finalizeAndVerify({ draftId: 'draft_mono', cartridge: mono }, { persist: false });
    expect(res.status).toBe('FAILED');
    if (res.status === 'FAILED') {
      const codes = res.errors.map((e) => e.code);
      expect(codes).toEqual(expect.arrayContaining(['MONOCHROME_COLOR', 'FLAT_ROOM_COLORS', 'DUPLICATE_NPC_COLOR']));
    }

    const indistinct = clone(analystSample) as any;
    indistinct.world.colorPalette = { primary: '#2563EB', secondary: '#2664EC', accent: '#1D4ED8', wallTint: '#E0F2FE', floorTint: '#BAE6FD' };
    const indRes = await finalizeAndVerify({ draftId: 'draft_indistinct', cartridge: indistinct }, { persist: false });
    expect(indRes.status).toBe('FAILED');
    if (indRes.status === 'FAILED') {
      expect(indRes.errors.some((e) => e.code === 'INDISTINCT_PALETTE_COLORS')).toBe(true);
    }

    const scrub = await scrubContextDeterministically(buildDemoWorkspace(), { draftId: 'draft_npc_colors' });
    const { store } = await import('../src/storage/store');
    await store().set(`draft:${scrub.draftId}`, { workflowIR: scrub.workflowIR, ownerAccountId: 'acct-color', source: 'demo', partial: {} });
    const baseNpc = clone(salesSample.inobCharacters[0]);
    const wireGrey = (await wireInobCharacters({ draftId: scrub.draftId, charactersJson: [{ ...baseNpc, badgeColor: '#808080' }] }, 'acct-color')) as any;
    expect(wireGrey.status).toBe('FAILED');
    expect(wireGrey.errors.some((e: any) => e.code === 'MONOCHROME_COLOR')).toBe(true);

    const wireDup = (await wireInobCharacters({
      draftId: scrub.draftId,
      charactersJson: [
        { ...baseNpc, id: 'npc_1', badgeColor: '#059669' },
        { ...baseNpc, id: 'npc_2', badgeColor: '#06976A' },
      ],
    }, 'acct-color')) as any;
    expect(wireDup.status).toBe('FAILED');
    expect(wireDup.errors.some((e: any) => e.code === 'DUPLICATE_NPC_COLOR')).toBe(true);

    const tier1 = await getTier1Menu();
    expect(tier1.estimatedTokens).toBeLessThanOrEqual(520);
  });
});

describe('MCP delivery', () => {
  const actor = 'test-builder';
  it('asks for a destination before extracting', async () => {
    expect(await extractJiraContextBrief({ useDemoWorkspace: true }, actor)).toMatchObject({ errors: [{ code: 'TARGET_REQUIRED' }] });
  });
  it('merges a tonal palette, exports the template and blocks lost Jira work', async () => {
    const brief = await extractJiraContextBrief({ useDemoWorkspace: true, deliveryTarget: 'localhost' }, actor);
    if (!('draftId' in brief)) throw Error(JSON.stringify(brief));
    const domainPack = 'occ-02-biz-sales-hr';
    const seed = loadTemplate(domainPack);
    const patchJson = JSON.stringify({ world: { colorPalette: { primary: '#106565', secondary: '#297E7E', accent: '#F59E0B' } },
      osProfile: { initialOpenApp: 'sheet' }, tasks: [{ id: seed.tasks[0].id, title: 'Check pipeline' }] });
    expect(await finalizeAndVerifyAction({ draftId: brief.draftId, domainPack }, actor)).toMatchObject({ errors: [{ code: 'RESOURCES_REQUIRED' }] });
    const bundle = await fetchTier2SkillContract({ draftId: brief.draftId, moduleIds: domainPack }, actor);
    if (!('vault' in bundle)) throw Error('missing resources');
    expect(Object.keys(bundle.vault.availableKeys[0]).sort()).toEqual(['configured','provider','traits','varName']);
    expect(bundle.vault.elements.map(e => e.element)).toContain('character_voice');
    const result = await finalizeAndVerifyAction({ draftId: brief.draftId, domainPack, patchJson }, actor);
    if (!('cartridge' in result) || !result.cartridge) throw Error(JSON.stringify(result));
    expect(await exportCartridge({ cartridgeId: result.cartridgeId }, 'different-user')).toMatchObject({ status: 'FAILED' });
    expect(await exportCartridge({ cartridgeId: result.cartridgeId }, actor)).toMatchObject({ cartridge: { id: result.cartridgeId } });
    const c = result.cartridge;
    expect(c.tasks[0]).toMatchObject({ title: 'Check pipeline', completionPredicate: seed.tasks[0].completionPredicate });
    expect(c.osProfile.initialOpenApp).toBe('sheet');
    expect(c.world.colorPalette.secondary).toBe('#297E7E');
    const target = c.osProfile.vfsFiles.find(f => f.editable)!;
    target.content = '## ROI points';
    c.tasks[0].completionPredicate = { stateKey: 'vfs:' + target.path, operator: 'contains', expectedValue: 'ROI' };
    c.tasks[0].triggerEvent = 'vfs:file_saved';
    const warning = await finalizeAndVerify({ cartridge: c }, { persist: false });
    expect(warning).toMatchObject({ status: 'PASS', warnings: [expect.stringContaining('already contains')] });
    c.tasks = seed.tasks;
    c.osProfile.seedMiniJiraTickets = [];
    c.osProfile.vfsFiles = [];
    c.osProfile.seedEmails = [];
    c.osProfile.phoneAlerts = [];
    c.inobCharacters = seed.inobCharacters;
    const failure = await finalizeAndVerify({ draftId: brief.draftId, cartridge: c }, { persist: false });
    if (failure.status !== 'FAILED') throw Error('Accepted missing work');
    expect(failure.errors.map(e => e.code)).toEqual(expect.arrayContaining(['MISSING_ISSUE', 'MISSING_ARTIFACT', 'MISSING_STAKEHOLDER']));
  });
  it('includes compatible props outside the starter scene', async () => {
    const response = JSON.stringify(await fetchTier2Contracts('realistic-3d,occ-02-biz-sales-hr'));
    for (const id of ['deal_bell', 'contract_folder', 'office_plant']) expect(response).toContain(id);
  });
});

describe('Live AI brain & custom 3D catalog guarantees', () => {
  it('ships real non-stand-in custom GLB assets on disk and embeds CareerSim design rules', async () => {
    const catalogPath = path.resolve(__dirname, '../skills/realistic-3d-assets/references/glb-catalog.json');
    const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as {
      props: Record<string, { file: string; standIn?: boolean }>;
    };
    const customEntries = Object.entries(catalog.props).filter(([, p]) => p.file.startsWith('models/custom/'));
    expect(customEntries.length).toBeGreaterThanOrEqual(18);
    for (const [id, prop] of customEntries) {
      expect(prop.standIn, `${id} should use bespoke custom model`).toBeFalsy();
      const abs = path.resolve(__dirname, '../static/app-ui/public', prop.file);
      expect(fs.existsSync(abs), `missing custom GLB ${abs}`).toBe(true);
      expect(fs.statSync(abs).size).toBeGreaterThan(1024);
    }

    const tier2 = await fetchTier2Contracts('intake-router');
    const mod = tier2.loaded.find((m) => m.id === 'intake-router')?.content as { simulationDesignRules?: string };
    expect(mod?.simulationDesignRules).toContain('Private Screen Boundary');
    expect(searchResources({ query: 'Private Screen Boundary' }).total).toBeGreaterThan(0);
    expect(searchResources({ query: 'scripted_fallback_verified' }).total).toBe(0);
  });

  it('rejects shallow <80 char NPC personas and fails Gate 5 when live AI probe fails', async () => {
    const shallow = clone(salesSample);
    shallow.inobCharacters[0].systemPrompt = 'Too short.';
    expect(SimulationCartridgeSchema.safeParse(shallow).success).toBe(false);
    const probeShallow = await runBrain3dProbe(shallow, { live: false });
    expect(probeShallow.errors.some((e) => e.code === 'PERSONA_TOO_SHALLOW')).toBe(true);

    clearModelCache();
    process.env.KEY_1 = 'AQ.Ab8RN6Itestkeyfail_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    setFetchForTests(async () => new Response('{"error":"upstream failed"}', { status: 500 }));
    try {
      const failed = await runBrain3dProbe(clone(salesSample), { live: true });
      expect(failed.summary.connectivityMode).toBe('failed');
      expect(failed.errors.some((e) => e.code === 'LIVE_AI_PROBE_FAILED')).toBe(true);
    } finally {
      setFetchForTests(null);
      clearModelCache();
      delete process.env.KEY_1;
    }
  });
});
