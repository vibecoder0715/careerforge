import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, XCircle, Send, RotateCcw, X } from 'lucide-react';
import { call, inForge } from '../api';
import type { Scorecard, SimulationCartridge } from '../types';
import { Banner, Pill } from '../components/ui';
import { useDialogFocus } from '../components/useDialogFocus';

interface Props {
  scorecard: Scorecard;
  cartridge: SimulationCartridge;
  defaultIssueKey?: string | null;
  onClose: () => void;
  onRetry: () => void;
}

const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;

/** End-of-shift 2-layer scorecard: Layer 1 Gherkin checks + Layer 2 competency rubric. */
export function ScorecardModal({ scorecard: sc, cartridge, defaultIssueKey, onClose, onRetry }: Props) {
  const supportive = sc.gradingMode === 'SUPPORTIVE_PERMISSIVE';
  const [issueKey, setIssueKey] = useState(defaultIssueKey ?? cartridge.sourceIssueKeys[0] ?? '');
  const [posting, setPosting] = useState(false);
  const [posted, setPosted] = useState<{ issueKey: string; commentId?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const passed = sc.verdict === 'PASS';
  const key = issueKey.trim().toUpperCase();
  const dialog = useRef<HTMLDivElement>(null);

  // Focus the dialog itself first (keeps the score in view), trap Tab, restore focus on close.
  useDialogFocus(dialog, { focusContainer: true });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function publish() {
    setErr(null);
    if (!ISSUE_KEY_RE.test(key)) return setErr('Enter a Jira issue key such as ACME-12.');
    setPosting(true);
    try {
      const res = await call<{ issueKey: string; commentId?: string }>('publishDebrief', { issueKey: key, attemptId: sc.attemptId });
      setPosted(res);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPosting(false);
    }
  }

  const headline = passed ? (supportive ? 'Lovely work. You are ready for the next step.' : 'Shift passed.') : supportive ? 'Good start. A few things to practise next time.' : 'Not passed yet. Here is what to practise.';

  return (
    <div className="modal-overlay scorecard-overlay" role="presentation">
      <div className="modal-content scorecard" role="dialog" aria-modal="true" aria-labelledby="scorecard-title" id="scorecard-modal" ref={dialog} tabIndex={-1}>
        <button className="scorecard-close btn-text" onClick={onClose} aria-label="Close scorecard">
          <X size={18} />
        </button>
        <div className="scorecard-head">
          <div className={`score-ring ${passed ? 'pass' : 'fail'}`} aria-label={`Overall score ${sc.overallScore} out of 100`}>
            <span className="score-num">{sc.overallScore}</span>
            <span className="score-of">/100</span>
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="inline" style={{ gap: 8, marginBottom: 4 }}>
              <Pill kind={passed ? 'pass' : supportive ? 'warning' : 'fail'} label={passed ? 'Passed' : 'Needs practice'} />
              <Pill kind="info" label={supportive ? 'Supportive coaching' : 'Strict grading'} />
              <span className="text-tertiary">Pass mark {sc.passingScore}</span>
            </div>
            <h3 className="modal-title" id="scorecard-title" style={{ marginBottom: 2 }}>{headline}</h3>
            <p className="card-desc">{sc.cartridgeTitle}</p>
          </div>
        </div>

        <p className="scorecard-debrief">{sc.debrief}</p>

        <div className="scorecard-grid">
          <section>
            <h4 className="section-title" style={{ marginTop: 0 }}>Layer 1 · Task checks ({sc.layer1.deterministicScore}%)</h4>
            <table className="cf-table">
              <thead>
                <tr>
                  <th scope="col">Task</th>
                  <th scope="col">Weight</th>
                  <th scope="col">Result</th>
                </tr>
              </thead>
              <tbody>
                {sc.layer1.perTask.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <strong>{t.title}</strong>
                      <div className="text-tertiary">{t.evidence}</div>
                    </td>
                    <td>{t.weight}</td>
                    <td>{t.passed ? <CheckCircle2 size={18} color="var(--status-safe-border)" aria-label="Passed" /> : <XCircle size={18} color="var(--status-critical-border)" aria-label="Not passed" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section>
            <h4 className="section-title" style={{ marginTop: 0 }}>
              Layer 2 · Competencies <span className="text-tertiary">({sc.layer2Source === 'llm' ? `AI evaluator${sc.model ? ` · ${sc.model}` : ''}` : 'deterministic fallback'})</span>
            </h4>
            <div className="stack" style={{ gap: 10 }}>
              {sc.competencies.map((c) => (
                <div key={c.name} className="competency">
                  <div className="competency-head">
                    <strong>{c.name}</strong>
                    <span>
                      {c.score}
                      <span className="text-tertiary"> · weight {c.weight}</span>
                    </span>
                  </div>
                  <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={c.score} aria-label={c.name}>
                    <span style={{ width: `${Math.max(2, Math.min(100, c.score))}%` }} className={c.score >= sc.passingScore ? 'good' : c.score >= sc.passingScore - 20 ? 'mid' : 'low'} />
                  </div>
                  <p className="text-tertiary" style={{ marginTop: 4 }}>{c.rationale}</p>
                </div>
              ))}
            </div>
          </section>
        </div>

        <div className="scorecard-grid">
          <section>
            <h4 className="section-title">{supportive ? 'What went well' : 'Strengths'}</h4>
            {sc.strengths.length ? <ul className="cf-list">{sc.strengths.map((s, i) => <li key={i}>{s}</li>)}</ul> : <p className="text-tertiary">No strengths recorded yet. Complete a task to earn one.</p>}
          </section>
          <section>
            <h4 className="section-title">{supportive ? 'Try this next time' : 'Coaching'}</h4>
            {sc.coaching.length ? <ul className="cf-list">{sc.coaching.map((s, i) => <li key={i}>{s}</li>)}</ul> : <p className="text-tertiary">Nothing to fix. Well done.</p>}
          </section>
        </div>

        <div className="scorecard-publish" id="publish-panel">
          <div className="field" style={{ marginBottom: 8 }}>
            <label htmlFor="publish-issue">Post this scorecard to a Jira issue</label>
            <div className="inline">
              <input id="publish-issue" type="text" value={issueKey} onChange={(e) => setIssueKey(e.target.value)} placeholder="ACME-12" style={{ maxWidth: 200 }} disabled={!inForge || posting || !!posted} />
              <button className="btn-clay" onClick={publish} disabled={!inForge || posting || !!posted} id="post-scorecard">
                <Send size={15} /> {posting ? 'Posting…' : posted ? 'Posted' : 'Post Scorecard to Jira'}
              </button>
            </div>
            <span className="hint">The comment is re-scrubbed before posting: aliases stay, raw names and keys never leave CareerForge.</span>
          </div>
          {!inForge && <p className="hint">Posting to Jira works when CareerForge runs inside Jira.</p>}
          {posted && <Banner kind="ok">Scorecard posted to {posted.issueKey} as a Jira comment.</Banner>}
          {err && <Banner kind="error">{err}</Banner>}
        </div>

        <div className="modal-actions">
          <button className="btn-outlined" onClick={onRetry}>
            <RotateCcw size={15} /> Try again
          </button>
          <button className="btn-clay" onClick={onClose}>
            Back to simulations
          </button>
        </div>
      </div>
    </div>
  );
}
