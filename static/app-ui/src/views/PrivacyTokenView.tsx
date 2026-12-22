import { Fragment, useMemo } from 'react';
import { ArrowRight, Eye, EyeOff, Network } from 'lucide-react';
import type { LatestVerification, ScrubView, WorkspaceState } from '../types';
import type { Page } from '../components/Sidebar';
import { Pill } from '../components/ui';

interface Props {
  state: WorkspaceState;
  scrub: ScrubView | null;
  navigate: (p: Page) => void;
}

const ALIAS_RE = /(\[(?:EMAIL|PERSON|CLIENT|SECRET|HOST|DOMAIN|AMOUNT|PHONE|ID|PATIENT|MRN)_[A-Z0-9]+\])/g;
const IS_ALIAS = /^\[[A-Z]+_[A-Z0-9]+\]$/;
const TYPE_LABEL: Record<string, string> = { EMAIL: 'Emails', PERSON: 'People', CLIENT: 'Clients', SECRET: 'Secrets', HOST: 'Hosts / IPs', DOMAIN: 'Domains', AMOUNT: 'Amounts', PHONE: 'Phones', ID: 'IDs', PATIENT: 'Patients', MRN: 'Record numbers' };

/** Highlight typed aliases in the scrubbed text. */
function Highlighted({ text }: { text: string }) {
  const parts = text.split(ALIAS_RE);
  return (
    <>
      {parts.map((p, i) => (IS_ALIAS.test(p) ? <mark key={i} className={`alias-mark alias-${p.slice(1, p.indexOf('_')).toLowerCase()}`}>{p}</mark> : <Fragment key={i}>{p}</Fragment>))}
    </>
  );
}

/** 4-6 sentence Gherkin build report, built only from aliased IR + telemetry (no LLM call). */
function buildReport(scrub: ScrubView, latest: LatestVerification | null): string[] {
  const ir = scrub.workflowIR;
  const t = scrub.telemetry;
  const ac = ir.steps.reduce((s, x) => s + x.gherkinAC.length, 0);
  const types = Object.entries(t.aliasBreakdown).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${(TYPE_LABEL[k] ?? k).toLowerCase()}`);
  const out = [
    `CareerForge read ${ir.steps.length} work item${ir.steps.length === 1 ? '' : 's'} from ${scrub.source === 'demo' ? 'the sample ACME workspace' : `Jira project ${ir.sourceProjectKey}`}${ir.supplementalNotes.length ? ` plus ${ir.supplementalNotes.length} SOP note line${ir.supplementalNotes.length === 1 ? '' : 's'}` : ''}.`,
    `Before any AI call it replaced ${t.entitiesAliased} sensitive value${t.entitiesAliased === 1 ? '' : 's'}${types.length ? ` (${types.join(', ')})` : ''} with typed aliases, and the raw values stay in Forge storage.`,
    `The compiled Workflow IR is ${t.compiledIrTokens.toLocaleString()} tokens instead of ${t.rawTokens.toLocaleString()} raw tokens, a ${t.savingsPct}% saving.`,
    `It found ${ac} Gherkin acceptance line${ac === 1 ? '' : 's'} and suggests the ${ir.suggestedDomain} pack for the role "${ir.extractedRoleHint || 'New hire'}".`,
    ir.teamworkGraph.linkedItems > 0 ? `The Teamwork Graph added ${ir.teamworkGraph.linkedItems} linked work item${ir.teamworkGraph.linkedItems === 1 ? '' : 's'} to the dependency order.` : 'The Teamwork Graph returned no linked items, so task order comes from the Jira fields alone.',
  ];
  if (latest && latest.draftId === scrub.draftId) {
    const failed = latest.gates.filter((g) => g.status === 'FAIL').map((g) => g.name.replace(/_/g, ' '));
    out.push(latest.status === 'PASS' ? 'The last build from this draft passed all 5 verification gates and is playable now.' : `The last build from this draft failed ${failed.join(', ')} with ${latest.errors.length} error${latest.errors.length === 1 ? '' : 's'} to fix.`);
  }
  return out.slice(0, 6);
}

export function PrivacyTokenView({ state, scrub, navigate }: Props) {
  const report = useMemo(() => (scrub ? buildReport(scrub, state.latestVerification) : []), [scrub, state.latestVerification]);

  if (!scrub) {
    return (
      <div className="page-container" id="privacy-page">
        <h1 className="page-title">Privacy &amp; Tokens</h1>
        <div className="home-cards">
          <section className="action-banner" aria-labelledby="privacy-empty-title">
            <div className="banner-content" style={{ flex: 1, minWidth: 260 }}>
              <h4 id="privacy-empty-title">Nothing scrubbed yet</h4>
              <p>Load the sample workspace or pick Jira issues on Intake. This page then shows exactly what the AI receives and how many tokens it saves.</p>
            </div>
            <button className="btn-clay" onClick={() => navigate('intake')}>
              Go to Intake <ArrowRight size={15} />
            </button>
          </section>
          <div className="stat-grid" id="token-meter" aria-label="Token savings (no data yet)">
            <div className="stat-card"><div className="stat-num">0</div><div className="stat-lbl">Raw Tokens</div></div>
            <div className="stat-card"><div className="stat-num">0</div><div className="stat-lbl">Compiled IR Tokens</div></div>
            <div className="stat-card"><div className="stat-num">–</div><div className="stat-lbl">Saved</div></div>
          </div>
        </div>
      </div>
    );
  }

  const t = scrub.telemetry;
  const ratio = t.rawTokens > 0 ? Math.max(2, Math.min(100, Math.round((t.compiledIrTokens / t.rawTokens) * 100))) : 100;
  return (
    <div className="page-container" id="privacy-page">
      <div className="inline" style={{ justifyContent: 'space-between', marginBottom: 20 }}>
        <h1 className="page-title" style={{ margin: 0 }}>Privacy &amp; Tokens</h1>
        <span className="status-chip safe">Zero raw PII sent to AI</span>
      </div>

      <section id="token-meter" aria-labelledby="meter-title">
        <h3 id="meter-title" className="section-title" style={{ marginTop: 0 }}>Token savings</h3>
        <div className="stat-grid">
          <div className="stat-card">
            <div className="stat-num">{t.rawTokens.toLocaleString()}</div>
            <div className="stat-lbl">Raw Tokens</div>
          </div>
          <div className="stat-card">
            <div className="stat-num">{t.compiledIrTokens.toLocaleString()}</div>
            <div className="stat-lbl">Compiled IR Tokens</div>
          </div>
          <div className="stat-card resolved">
            <div className="stat-num">{t.savingsPct}%</div>
            <div className="stat-lbl">Saved</div>
          </div>
        </div>
        <div className="token-bar" aria-hidden>
          <span className="raw" />
          <span className="ir" style={{ width: `${ratio}%` }} />
        </div>
        <p className="text-tertiary" style={{ marginTop: 6 }}>Raw = full Jira JSON with ADF, comments and fields. IR = the aliased Gherkin workflow the AI reads.</p>
      </section>

      <section id="alias-diff" aria-labelledby="diff-title">
        <h3 id="diff-title" className="section-title">Raw vs typed aliases</h3>
        <div className="diff-columns">
          <div className="diff-col">
            <div className="diff-col-head">
              <Eye size={15} /> Raw (visible to you only)
            </div>
            <pre className="diff-viewer raw-pane">{scrub.rawExcerptForOwner || '(no raw text)'}</pre>
          </div>
          <div className="diff-col">
            <div className="diff-col-head">
              <EyeOff size={15} /> What the AI receives
            </div>
            <pre className="diff-viewer alias-pane">
              <Highlighted text={scrub.scrubbedExcerpt || '(empty)'} />
            </pre>
          </div>
        </div>
      </section>

      <div className="privacy-grid">
        <section className="panel" aria-labelledby="alias-title">
          <h4 id="alias-title">Aliases ({t.entitiesAliased})</h4>
          <p className="panel-desc">Masked previews only. The full alias map never leaves Forge storage.</p>
          <div className="inline" style={{ marginBottom: 10 }}>
            {Object.entries(t.aliasBreakdown)
              .filter(([, n]) => n > 0)
              .map(([k, n]) => (
                <span key={k} className="roadmap-chip">
                  {TYPE_LABEL[k] ?? k}: {n}
                </span>
              ))}
          </div>
          <div className="alias-table" role="table" aria-label="Alias preview">
            {scrub.aliasPreviewDiff.slice(0, 24).map((a) => (
              <div key={a.alias} role="row" className="alias-row">
                <span role="cell">
                  <mark className={`alias-mark alias-${a.type.toLowerCase()}`}>{a.alias}</mark>
                </span>
                <span role="cell" className="text-secondary">{a.maskedPreview}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="panel" id="build-report" aria-labelledby="report-title">
          <h4 id="report-title">Gherkin build report</h4>
          <p className="build-report">{report.join(' ')}</p>
          <div className="inline" style={{ marginTop: 12 }}>
            <Pill kind={scrub.teamworkGraph.status === 'ok' ? 'ok' : 'info'} label={`Teamwork Graph: ${scrub.teamworkGraph.status.replace(/_/g, ' ')}`} />
            {scrub.teamworkGraph.note && <span className="text-tertiary">{scrub.teamworkGraph.note}</span>}
          </div>
          <details style={{ marginTop: 10 }}>
            <summary>
              <Network size={13} style={{ verticalAlign: -2 }} /> Workflow steps ({scrub.workflowIR.steps.length})
            </summary>
            {scrub.workflowIR.steps.map((s) => (
              <div key={s.id} className="details-body">
                <strong>{s.issueKey}</strong> {s.summary}
                {s.dependsOn.length > 0 && <span className="text-tertiary"> · after {s.dependsOn.join(', ')}</span>}
                {s.gherkinAC.length > 0 && (
                  <ul className="cf-list" style={{ marginTop: 4 }}>
                    {s.gherkinAC.slice(0, 4).map((l, i) => (
                      <li key={i}>
                        <Highlighted text={l} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </details>
        </section>
      </div>
    </div>
  );
}
