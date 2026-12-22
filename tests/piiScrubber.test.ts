import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryStore, setStore, store } from '../src/storage/store';
import { AliasEngine, scrubContextCore, scrubContextDeterministically, scrubFreeText, type RawContextInput } from '../src/privacy/piiScrubber';
import { rescanForPii, scanForPii } from '../src/privacy/piiRescanner';
import { buildDemoWorkspace } from '../src/jira/demoSeeder';

const RAW_ORIGINALS = [
  'sarah.chen@acmeretail.com',
  'marcus.lee@acmeretail.com',
  'helen.brooks@northwind-logistics.com',
  'Sarah Chen',
  'Marcus Lee',
  'Priya Nair',
  'Daniel Okafor',
  'Helen Brooks',
  'Northwind Logistics Ltd',
  'Acme Retail Group',
  '10.42.8.15',
  '$48,500',
  '$41,225',
  'USD 50,000',
  '+60 12-345 6789',
  'EMP-48213',
  'sk-live_4f9a1c7e2b8d6a0f3e5c9b1a7d2e4f60',
  'crm.acme.internal',
];

describe('scrubContextDeterministically — typed aliasing', () => {
  beforeEach(() => setStore(new MemoryStore()));

  it('maps every entity type to deterministic typed aliases and never to [REDACTED]', () => {
    const engine = new AliasEngine();
    const text =
      'Hi Sarah, email john.doe@acme.com or call +1 415-555-0134. Acme Retail Group owes $48,500; VPN 10.0.4.22 at https://jira.acme.internal/x. ' +
      'Token AIzaSyD3-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa and AQ.Ab8RN6aaaaaaaaaaaaaaaaaaaaaaaaaaaa, plus sk-proj-abcdefghijklmnopqrstu. SSN 123-45-6789. Patient: Jane Rivera, MRN 00482913.';
    engine.registerPerson('Sarah Chen', 'Director');
    const out = engine.scrub(text);
    expect(out).toContain('[PERSON_1]');
    expect(out).toContain('[EMAIL_1]');
    expect(out).toContain('[PHONE_1]');
    expect(out).toContain('[CLIENT_A]');
    expect(out).toContain('[AMOUNT_1]');
    expect(out).toMatch(/\[HOST_\d\]/);
    expect(out).toMatch(/\[SECRET_1\].*\[SECRET_2\].*\[SECRET_3\]/);
    expect(out).toContain('[ID_1]');
    expect(out).toContain('[PATIENT_1]');
    expect(out).toContain('[MRN_1]');
    expect(out).not.toContain('[REDACTED');
    for (const raw of ['Sarah', 'john.doe@acme.com', '415-555-0134', 'Acme Retail Group', '$48,500', '10.0.4.22', 'AIzaSy', 'AQ.Ab8', 'sk-proj', '123-45-6789', 'Jane Rivera', '00482913']) {
      expect(out).not.toContain(raw);
    }
  });

  it('is deterministic and consistent: the same entity always gets the same alias', () => {
    const a = scrubContextCore(buildDemoWorkspace(), 'd1');
    const b = scrubContextCore(buildDemoWorkspace(), 'd2');
    expect(JSON.stringify(a.result.workflowIR)).toBe(JSON.stringify(b.result.workflowIR));
    expect(a.piiMap.aliases).toEqual(b.piiMap.aliases);
    const sarah = Object.entries(a.piiMap.aliases).find(([, v]) => v === 'Sarah Chen')?.[0];
    expect(sarah).toMatch(/^\[PERSON_\d+\]$/);
    // First-name-only mentions map to the same alias.
    expect(a.scrubbedPlainText).not.toMatch(/\bSarah\b/);
    expect(a.scrubbedPlainText).toContain(sarah!);
  });

  it('keeps zero raw originals in the Workflow IR and reaches the 75%+ token reduction on the sample workspace', () => {
    const core = scrubContextCore(buildDemoWorkspace(), 'd3');
    const ir = JSON.stringify(core.result.workflowIR);
    for (const raw of RAW_ORIGINALS) expect(ir).not.toContain(raw);
    expect(core.scrubbedPlainText).not.toContain('sk-live_');
    expect(core.result.telemetry.savingsPct).toBeGreaterThanOrEqual(75);
    expect(core.result.telemetry.entitiesAliased).toBeGreaterThanOrEqual(12);
    const types = Object.keys(core.result.telemetry.aliasBreakdown);
    for (const t of ['EMAIL', 'PERSON', 'CLIENT', 'HOST', 'AMOUNT', 'SECRET', 'PHONE', 'ID']) expect(types).toContain(t);
  });

  it('parses Gherkin acceptance criteria and blocked-by dependencies (Jira links + Teamwork Graph)', () => {
    const { workflowIR } = scrubContextCore(buildDemoWorkspace(), 'd4').result;
    const s2 = workflowIR.steps.find((s) => s.issueKey === 'ACME-102')!;
    expect(s2.gherkinAC.map((l) => l.split(' ')[0])).toEqual(['Given', 'When', 'Then']);
    const s3 = workflowIR.steps.find((s) => s.issueKey === 'ACME-103')!;
    expect(s3.dependsOn).toEqual([s2.id]);
    expect(workflowIR.suggestedDomain).toBe('occ-02-biz-sales-hr');
    expect(workflowIR.teamworkGraph.linkedItems).toBe(4);
    expect(workflowIR.artifactsMentioned).toEqual(expect.arrayContaining(['Q4_Pipeline.csv', 'Renewal_Terms.md']));
  });

  it('masked alias previews never contain the original value', () => {
    const core = scrubContextCore(buildDemoWorkspace(), 'd5');
    const previews = JSON.stringify(core.result.aliasPreviewDiff);
    for (const raw of RAW_ORIGINALS) expect(previews).not.toContain(raw);
    expect(core.result.aliasPreviewDiff.every((p) => p.alias.startsWith(`[${p.type}_`))).toBe(true);
  });

  it('persists the reversible map only in encrypted KVS secrets, never in the returned result', async () => {
    const res = await scrubContextDeterministically(buildDemoWorkspace(), { draftId: 'draft_test' });
    const map = await store().getSecret<{ aliases: Record<string, string> }>('pii-map:draft_test');
    expect(Object.values(map!.aliases)).toContain('sarah.chen@acmeretail.com');
    expect(await store().get('pii-map:draft_test')).toBeUndefined();
    const { rawExcerptForOwner: _owner, ...publicPart } = res;
    const out = JSON.stringify(publicPart);
    for (const raw of RAW_ORIGINALS) expect(out).not.toContain(raw);
    expect(await store().get('telemetry:draft_test')).toMatchObject({ rawTokens: res.telemetry.rawTokens });
  });

  it('rescanForPii catches injected leaks with exact dot-paths', async () => {
    await scrubContextDeterministically(buildDemoWorkspace(), { draftId: 'draft_leak' });
    const cartridge = {
      title: 'Clean title',
      osProfile: { seedEmails: [{ from: '[PERSON_1]', body: 'Ping Sarah Chen at 10.42.8.15' }] },
      inobCharacters: [{ systemPrompt: 'Northwind Logistics Ltd is the client. Reach me at sarah.chen@acmeretail.com', secret: 'AQ.Ab8RN6zzzzzzzzzzzzzzzzzzzzzzzzzz' }],
    };
    const leaks = await rescanForPii(JSON.stringify(cartridge), 'draft_leak');
    const paths = leaks.map((l) => `${l.path}:${l.type}`);
    expect(paths).toEqual(expect.arrayContaining([
      'osProfile.seedEmails[0].body:PERSON',
      'osProfile.seedEmails[0].body:HOST',
      'inobCharacters[0].systemPrompt:CLIENT',
      'inobCharacters[0].systemPrompt:EMAIL',
      'inobCharacters[0].secret:SECRET',
    ]));
    expect(JSON.stringify(leaks)).not.toContain('sarah.chen@acmeretail.com');
    expect(scanForPii(JSON.stringify({ title: '[PERSON_1] meets [CLIENT_A] at [HOST_1]' }), undefined)).toEqual([]);
  });

  it('scrubFreeText aliases trainee input before it can reach an LLM', () => {
    const out = scrubFreeText('My manager is Dr. Alan Smith, reach him at alan@corp.io or 192.168.1.20');
    expect(out).not.toMatch(/Alan|Smith|alan@corp\.io|192\.168/);
    expect(out).toMatch(/\[PERSON_1\].*\[EMAIL_1\].*\[HOST_1\]/);
  });

  it('handles empty and minimal workspaces without throwing', () => {
    const raw: RawContextInput = { source: 'jira', projectKey: 'EMPTY', issues: [] };
    const { result } = scrubContextCore(raw);
    expect(result.workflowIR.steps).toEqual([]);
    expect(result.telemetry.entitiesAliased).toBe(0);
  });

  it('catches credentialed URIs, accented names, and national phones without corrupting tech terms, compound labels, or shift/port ranges', () => {
    const engine = new AliasEngine();
    const text = [
      'Deploy ASP.NET + Socket.io service on ports 8000-8080 during shift 0900-1700.',
      'Fix Customer-Facing Portal and Patient-Portal Login timeout.',
      'Contact: Chloé Martin, Owner - José García.',
      'DB postgres://admin:S3cr3tPass@db.acme.internal:5432/prod and https://ops:TopSecret99@ci.acme.internal/hook',
      'Phones: 012-3456789, 07700 900123, 9123-4567.',
    ].join('\n');
    const out = engine.scrub(text);
    expect(out).toContain('ASP.NET');
    expect(out).toContain('Socket.io');
    expect(out).toContain('8000-8080');
    expect(out).toContain('0900-1700');
    expect(out).toContain('Customer-Facing Portal');
    expect(out).toContain('Patient-Portal Login');
    expect(out).not.toMatch(/Chloé|Martin|José|García|S3cr3tPass|TopSecret99|012-3456789|07700 900123|9123-4567/);
    expect(out).toMatch(/Contact: \[PERSON_1\], Owner - \[PERSON_2\]/);
    expect(out).toMatch(/\[SECRET_1\].*\[SECRET_2\]/);
    expect(scanForPii(JSON.stringify({ msg: 'postgres://admin:S3cr3tPass@db.internal/x and Chloé Martin' }), engine.piiMap()).map((l) => l.type)).toEqual(
      expect.arrayContaining(['SECRET', 'PERSON']),
    );
  });

  it('seedFromPiiMap reuses exact source aliases when scrubbing play-time trainee turns', () => {
    const core = scrubContextCore(buildDemoWorkspace(), 'd_seed');
    const play = new AliasEngine();
    play.seedFromPiiMap(core.piiMap);
    const out = play.scrub('Can I tell Sarah that Northwind wants a discount?');
    const sarah = Object.entries(core.piiMap.aliases).find(([, v]) => v === 'Sarah Chen')?.[0];
    const northwind = Object.entries(core.piiMap.aliases).find(([, v]) => v === 'Northwind Logistics Ltd')?.[0];
    expect(out).toContain(sarah!);
    expect(out).toContain(northwind!);
    expect(out).not.toMatch(/Sarah|Northwind/);
  });

  it('preserves trailing punctuation on URLs, catches new secret formats and Irish/Scottish/hyphenated surnames, and detects SSN/IC/card/MRN in Gate 3', () => {
    const engine = new AliasEngine();
    const text = [
      'See https://crm.acme.internal/docs. Also check https://intranet.corp.local/app; thanks.',
      'Owner: Sean O\'Connor, Buyer: Claire McDonald, Approver - Jean-Luc Picard.',
      'Tokens: ATATT3xFfGF0123456789abcdefghij0123456789, tsk_abcdefghijklmnopqrstuvwx, msy_abcdefghijklmnopqrstuvwx, sk_' + 'A1b2C3d4'.repeat(6),
    ].join('\n');
    const out = engine.scrub(text);
    expect(out).toContain('[HOST_1].');
    expect(out).toContain('[HOST_2];');
    expect(out).not.toMatch(/O'Connor|McDonald|Jean-Luc|Picard|ATATT3x|tsk_|msy_|A1b2C3d4/);
    expect(out).toMatch(/\[SECRET_1\].*\[SECRET_2\].*\[SECRET_3\].*\[SECRET_4\]/);

    const leaks = scanForPii(
      JSON.stringify({
        ssn: '123-45-6789',
        ic: '900101-01-1234',
        card: '4111-1111-1111-1111',
        mrn: 'MRN-00482913',
        tok: 'tsk_abcdefghijklmnopqrstuvwx',
      }),
      undefined,
    );
    expect(leaks.map((l) => `${l.path}:${l.type}`)).toEqual(
      expect.arrayContaining(['ssn:ID', 'ic:ID', 'card:ID', 'mrn:MRN', 'tok:SECRET']),
    );
  });
});
