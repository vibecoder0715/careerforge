import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStore, newId, setStore, store } from '../src/storage/store';
import { cloudIdFromContext } from '../src/identity';
import { extractJiraContextBrief } from '../src/mcp/actions';
import { harvestJira } from '../src/jira/harvester';
import { evaluateAttempt } from '../src/runtime/aiEvaluator';
import { npcRespond } from '../src/runtime/npcBridge';
import { evaluatePredicate, vfsBaseline } from '../src/shared/evaluation';
import { simplifySpokenText } from '../src/shared/inobCore';
import { scrubContextDeterministically } from '../src/privacy/piiScrubber';
import { buildDemoWorkspace } from '../src/jira/demoSeeder';
import { clearModelCache, setFetchForTests } from '../src/llm/gemini';
import salesSample from './fixtures/sample-sales-cartridge.json';
import { SimulationCartridgeSchema } from '../src/types/cartridge';

const { mockRequestJira } = vi.hoisted(() => ({
  mockRequestJira: vi.fn(),
}));

vi.mock('@forge/api', () => {
  const route = (strings: TemplateStringsArray, ...vals: unknown[]) =>
    strings.reduce((acc, s, i) => acc + s + (i < vals.length ? encodeURIComponent(String(vals[i])) : ''), '');
  return {
    default: {
      asUser: () => ({ requestJira: mockRequestJira }),
    },
    route,
    getAppContext: () => ({ appAri: { appId: '3a01916a-9a4e-4d18-9431-8e5bca70c416' } }),
  };
});

beforeEach(() => {
  setStore(new MemoryStore());
  mockRequestJira.mockReset();
  clearModelCache();
  delete process.env.KEY_1;
  delete process.env.KEY_2;
  process.env.CAREERFORGE_ALLOW_KEYPOOL = '0';
});

describe('Runtime, identity, harvest, evaluation & speech regressions', () => {
  it('cloudIdFromContext reads direct cloudId, principal.cloudId, and installContext ARI', () => {
    expect(cloudIdFromContext({ cloudId: 'cloud-1' })).toBe('cloud-1');
    expect(cloudIdFromContext({ principal: { cloudId: 'cloud-2' } })).toBe('cloud-2');
    expect(cloudIdFromContext({ installContext: 'ari:cloud:jira::site/11111111-2222-3333-4444-555555555555' })).toBe('11111111-2222-3333-4444-555555555555');
    expect(cloudIdFromContext({})).toBeUndefined();
  });

  it('extractJiraContextBrief fails closed with CALLER_UNKNOWN without writing orphan KVS drafts', async () => {
    const res = (await extractJiraContextBrief({ useDemoWorkspace: true })) as { status: string; errors: Array<{ code: string }> };
    expect(res.status).toBe('FAILED');
    expect(res.errors[0]!.code).toBe('CALLER_UNKNOWN');
    const mem = store() as MemoryStore;
    expect(mem.data.size).toBe(0);
    expect(mem.secrets.size).toBe(0);
  });

  it('harvestJira filters cross-project issueKeys to the single harvested project', async () => {
    let seenJql = '';
    mockRequestJira.mockImplementation(async (url: string, init?: { body?: string }) => {
      if (url.includes('/rest/api/3/project/ACME')) {
        return new Response(JSON.stringify({ key: 'ACME', name: 'Acme' }), { status: 200 });
      }
      if (url.includes('/rest/api/3/field')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('/rest/api/3/search/jql')) {
        seenJql = JSON.parse(String(init?.body ?? '{}')).jql ?? '';
        return new Response(JSON.stringify({ issues: [{ id: '1', key: 'ACME-1', fields: { summary: 'One' } }], isLast: true }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    await harvestJira({ projectKey: 'ACME', issueKeys: ['ACME-1', 'OTHER-9', 'ACME-1'] });
    expect(seenJql).toContain('project = "ACME"');
    expect(seenJql).toContain('key in (ACME-1)');
    expect(seenJql).not.toContain('OTHER-9');
  });

  it('newId generates hex-suffixed IDs matching attempt/draft regexes', () => {
    const a = newId('attempt');
    const d = newId('draft');
    expect(a).toMatch(/^attempt_[a-z0-9]{10,30}$/);
    expect(d).toMatch(/^draft_[a-z0-9]{10,30}$/);
    expect(a).not.toBe(newId('attempt'));
  });

  it('evaluateAttempt greps VFS diffs, mail, ticket comments & dialogue with zero raw PII, and rejects when AI keys are missing', async () => {
    const scrub = await scrubContextDeterministically(buildDemoWorkspace(), { draftId: 'draft_eval_pii' });
    const cartridge = SimulationCartridgeSchema.parse(salesSample);
    const sarahAlias = scrub.aliasPreviewDiff.find((a) => a.type === 'PERSON')?.alias ?? '[PERSON_1]';
    const mailId = cartridge.osProfile.seedEmails[0]!.id;
    let capturedPrompt = '';
    process.env.KEY_2 = 'AQ.Ab8RN6Itestkeyeval_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    setFetchForTests((async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/models?')) {
        return new Response(JSON.stringify({ models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }] }), { status: 200 });
      }
      capturedPrompt = String(init?.body ?? '');
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      competencies: cartridge.evaluatorConfig.competencies.map((c) => ({ name: c.name, score: 80, rationale: 'Good email reply about Sarah Chen.' })),
                      strengths: ['Replied promptly to Northwind Logistics Ltd.'],
                      coaching: ['Keep notes crisp.'],
                      debrief: 'Solid attempt with Sarah Chen.',
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch);

    const card = await evaluateAttempt({
      cartridge,
      draftId: scrub.draftId,
      stateMap: {
        'mail:sent_count': 1,
        [`mail:replied:${mailId}`]: true,
        'vfs:/Users/intern/notes/Pitch_Notes.md': '# Pitch Notes for [CLIENT_A]\n- Customer pain: Need online orders\n- What we will build: Website + posters\n- Price and timeline (stay inside the 15% discount cap): Approved 15% cap per Sarah Chen at Northwind Logistics Ltd',
        'mini_jira:ACME-102.status': 'Done',
      },
      eventLog: [
        { ts: 1, event: 'sim:started' },
        { ts: 2, event: 'mail:sent', stateKey: 'mail:sent_count', value: 1 },
        { ts: 3, event: 'mail:replied', stateKey: `mail:replied:${mailId}`, value: true, detail: { body: 'Hi Sarah Chen, Northwind Logistics Ltd gets 15% cap and onboarding rollout support.' } },
        { ts: 4, event: 'mini_jira:status_changed', stateKey: 'mini_jira:BIZ-201.status', value: 'Done' },
      ],
      mailSent: [{ to: '[EMAIL_1]', subject: 'Renewal Addendum', body: 'Final 15% cap sent for Sarah Chen.', inReplyTo: mailId }],
      ticketComments: [{ key: 'BIZ-201', status: 'Done', author: 'You', text: 'Confirmed 15% cap with Northwind Logistics Ltd.' }],
      dialogue: [{ speaker: 'trainee', npcId: cartridge.inobCharacters[0]!.id, text: 'Sarah Chen approved the 15% cap.' }],
      transcript: '',
      durationSec: 45,
    });
    setFetchForTests(null);

    expect(capturedPrompt).not.toContain('Sarah Chen');
    expect(capturedPrompt).not.toContain('Northwind Logistics Ltd');
    expect(capturedPrompt).toContain(sarahAlias);
    expect(capturedPrompt).toContain('MODIFIED');
    expect(capturedPrompt).toContain('Final 15% cap sent');
    expect(capturedPrompt).toContain('Confirmed 15% cap');
    expect(card.layer2Source).toBe('llm');
    expect(card.debrief).not.toContain('Sarah Chen');
    expect(card.strengths.join(' ')).not.toContain('Northwind Logistics Ltd');

    // Without an AI key, active evaluation and NPC dialogue reject explicitly (zero fallback fabrication).
    delete process.env.KEY_2;
    await expect(
      evaluateAttempt({
        cartridge,
        draftId: scrub.draftId,
        stateMap: { 'mail:sent_count': 1, [`mail:replied:${mailId}`]: true },
        eventLog: [
          { ts: 1, event: 'sim:started' },
          { ts: 2, event: 'mail:sent', stateKey: 'mail:sent_count', value: 1 },
          { ts: 3, event: 'mail:replied', stateKey: `mail:replied:${mailId}`, value: true, detail: { body: 'discount policy onboarding support bakery budget potential' } },
        ],
        dialogue: [],
        transcript: '',
        durationSec: 30,
      }),
    ).rejects.toThrow(/No live AI evaluator key configured/i);

    await expect(
      npcRespond({ cartridge, npcId: cartridge.inobCharacters[0]!.id, userText: 'Hello there' }),
    ).rejects.toThrow(/No live AI key is configured/i);
  });

  it('evaluatePredicate accepts concise genuine edits while blocking deletion/splitting of seeded lines', () => {
    const path = '/Users/trainee/notes/Handoff_Notes.md';
    const seed = '# Handoff notes\n- Decisions:\n- Risks:\n- Next steps:\n';
    const base = vfsBaseline([{ path, content: seed }]);
    // Splitting or deleting lines fails exists and contains:
    expect(evaluatePredicate({ stateKey: `vfs:${path}`, operator: 'exists', expectedValue: true }, { [`vfs:${path}`]: '# Handoff\nnotes\n- Risks:' }, [], base).passed).toBe(false);
    expect(evaluatePredicate({ stateKey: `vfs:${path}`, operator: 'contains', expectedValue: 'Risks' }, { [`vfs:${path}`]: '- Risks:' }, [], base).passed).toBe(false);
    // Concise genuine replacement (even if its chars appear scattered in the seed) passes exists and contains:
    expect(evaluatePredicate({ stateKey: `vfs:${path}`, operator: 'exists', expectedValue: true }, { [`vfs:${path}`]: 'Hold' }, [], base).passed).toBe(true);
    expect(evaluatePredicate({ stateKey: `vfs:${path}`, operator: 'contains', expectedValue: '15%' }, { [`vfs:${path}`]: `${seed}- Approved: 15%` }, [], base).passed).toBe(true);
  });

  it('simplifySpokenText preserves English verb tenses cleanly', () => {
    expect(simplifySpokenText('We leveraged and utilized the playbook.')).toBe('We used and used the playbook.');
    expect(simplifySpokenText('She facilitates reviews while streamlining handoffs.')).toBe('She helps with reviews while simplifying handoffs.');
    expect(simplifySpokenText('Leveraging this approach streamlines onboarding.')).toBe('Using this approach simplifies onboarding.');
  });

  it('SimStore emits inob:mood_shift:<npcId> when dialogue shifts an NPC mood', async () => {
    const vfsPath = '../static/app-ui/src/os/vfsStore';
    type SimStoreCtor = new (cartridge: unknown) => {
      onEvent(fn: (e: { event: string }) => void): () => void;
      recordDialogue(npcId: string, userText: string, reply: string, mood: string, source?: string): void;
    };
    const { SimStore } = (await import(vfsPath)) as { SimStore: SimStoreCtor };
    const cartridge = SimulationCartridgeSchema.parse(salesSample);
    const s = new SimStore(cartridge);
    const events: string[] = [];
    s.onEvent((e) => events.push(e.event));
    const npcId = cartridge.inobCharacters[0]!.id;
    s.recordDialogue(npcId, 'Hello', 'Welcome!', 'supportive', 'llm');
    expect(events).toContain('inob:dialogue_turn');
    expect(events).toContain(`inob:mood_shift:${npcId}`);
    // Repeating the same mood does not re-emit mood_shift.
    events.length = 0;
    s.recordDialogue(npcId, 'Next?', 'Keep going!', 'supportive', 'llm');
    expect(events).toContain('inob:dialogue_turn');
    expect(events).not.toContain(`inob:mood_shift:${npcId}`);
  });
});
