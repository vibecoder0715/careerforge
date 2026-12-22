import api, { route } from '@forge/api';
import { rescanForPii, scanForPii } from '../privacy/piiRescanner';
import { AliasEngine, scrubFreeText } from '../privacy/piiScrubber';
import { redactSecrets } from '../shared/secretPatterns';

// Posts the sanitized Layer 1 + Layer 2 evaluation scorecard to the linked Jira issue as an ADF comment.

export interface Scorecard {
  attemptId: string;
  cartridgeId: string;
  cartridgeTitle: string;
  gradingMode: 'STRICT' | 'SUPPORTIVE_PERMISSIVE';
  passingScore: number;
  overallScore: number;
  verdict: 'PASS' | 'NEEDS_PRACTICE';
  layer1: { deterministicScore: number; passedTasks: string[]; failedTasks: string[]; perTask: Array<{ id: string; title: string; passed: boolean; weight: number; evidence: string }> };
  competencies: Array<{ name: string; weight: number; score: number; rationale: string }>;
  strengths: string[];
  coaching: string[];
  debrief: string;
  layer2Source: 'llm' | 'deterministic_fallback';
  model?: string;
  createdAt: number;
  /** Trainee who played the attempt; only they may publish it. */
  ownerAccountId?: string;
}

type Adf = Record<string, unknown>;
// ADF rejects empty text nodes and empty lists, so both get a visible placeholder.
const t = (text: string, marks?: Adf[]): Adf => ({ type: 'text', text: text || '-', ...(marks ? { marks } : {}) });
const para = (...c: Adf[]): Adf => ({ type: 'paragraph', content: c });
const cell = (text: string, header = false): Adf => ({ type: header ? 'tableHeader' : 'tableCell', attrs: {}, content: [para(t(text || '-'))] });
const row = (cells: string[], header = false): Adf => ({ type: 'tableRow', content: cells.map((c) => cell(c, header)) });
const bullets = (items: string[]): Adf => (items.filter(Boolean).length ? { type: 'bulletList', content: items.filter(Boolean).map((i) => ({ type: 'listItem', content: [para(t(i))] })) } : para(t('-')));

export function buildScorecardAdf(sc: Scorecard): Adf {
  // One alias space for the whole comment, so the same name never gets two different aliases.
  const engine = new AliasEngine();
  // Layer-1 evidence quotes trainee values via JSON.stringify, so a literal "\n" escape glues an 'n'
  // onto the next word ("\n012-3456789", "\nDr. Alan") and hides it from word-boundary patterns.
  const clean = (s: string) => redactSecrets(scrubFreeText(String(s ?? '').replace(/\\(?:[bfnrt]|u[0-9a-fA-F]{4})/g, ' '), engine)).slice(0, 600);
  const strong = [{ type: 'strong' }];
  return {
    type: 'doc',
    version: 1,
    content: [
      { type: 'heading', attrs: { level: 3 }, content: [t('CareerForge Simulation Scorecard')] },
      para(t('Simulation: ', strong), t(clean(sc.cartridgeTitle)), t('  ·  Attempt: '), t(sc.attemptId, [{ type: 'code' }])),
      para(
        t('Verdict: ', strong),
        t(`${sc.verdict === 'PASS' ? 'PASS' : 'NEEDS PRACTICE'} (${sc.overallScore}/100, passing ${sc.passingScore})`),
        t(`  ·  Grading mode: ${sc.gradingMode === 'SUPPORTIVE_PERMISSIVE' ? 'Supportive coach' : 'Strict'}`),
      ),
      { type: 'heading', attrs: { level: 4 }, content: [t('Layer 1 — Deterministic Gherkin evidence (0 LLM tokens)')] },
      {
        type: 'table',
        attrs: { isNumberColumnEnabled: false, layout: 'default' },
        content: [row(['Task', 'Weight', 'Result', 'Evidence'], true), ...sc.layer1.perTask.map((r) => row([clean(r.title), String(r.weight), r.passed ? 'Passed' : 'Not yet', clean(r.evidence)]))],
      },
      para(t(`Deterministic score: ${sc.layer1.deterministicScore}/100`)),
      { type: 'heading', attrs: { level: 4 }, content: [t(`Layer 2 — Competency rubric (${sc.layer2Source === 'llm' ? 'AI evaluator' : 'deterministic fallback'})`)] },
      { type: 'table', attrs: { isNumberColumnEnabled: false, layout: 'default' }, content: [row(['Competency', 'Weight', 'Score', 'Why'], true), ...sc.competencies.map((c) => row([clean(c.name), String(c.weight), String(c.score), clean(c.rationale)]))] },
      { type: 'heading', attrs: { level: 4 }, content: [t('Strengths')] },
      bullets(sc.strengths.map(clean)),
      { type: 'heading', attrs: { level: 4 }, content: [t(sc.gradingMode === 'SUPPORTIVE_PERMISSIVE' ? 'Friendly next steps' : 'Coaching items')] },
      bullets(sc.coaching.map(clean)),
      para(t('Debrief: ', strong), t(clean(sc.debrief))),
      para(t('Posted by CareerForge. All names, clients and hosts are typed aliases; no raw PII or keys are included.', [{ type: 'em' }])),
    ],
  };
}

export async function postScorecardComment(issueKey: string, sc: Scorecard, draftId?: string): Promise<{ commentId: string; issueKey: string }> {
  if (!/^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/.test(issueKey)) throw new Error('Invalid Jira issue key.');
  const adf = buildScorecardAdf(sc);
  // With the build's draftId the re-scan also checks every real name/client from the alias map.
  const leaks = draftId ? await rescanForPii(JSON.stringify(adf), draftId) : scanForPii(JSON.stringify(adf), undefined);
  if (leaks.length) throw new Error(`Scorecard blocked: ${leaks.length} raw entity pattern(s) detected (${leaks.map((l) => l.type).join(', ')}).`);
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: adf }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Jira comment failed (${res.status}): ${redactSecrets(body).slice(0, 160)}`);
  }
  const json = (await res.json()) as { id?: string };
  return { commentId: String(json.id ?? ''), issueKey };
}
