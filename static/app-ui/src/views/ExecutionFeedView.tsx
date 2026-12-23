import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle, Info, Search, Wrench, BookOpen, ShieldCheck, User, Cog, ArrowRight } from 'lucide-react';
import { call } from '../api';
import type { FeedEvent, LatestVerification, WorkspaceState } from '../types';
import type { Page } from '../components/Sidebar';
import { Pill, timeAgo } from '../components/ui';

type Filter = 'all' | 'mcp_call' | 'skill_loaded' | 'verifier';
const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'mcp_call', label: 'MCP Calls' },
  { id: 'skill_loaded', label: 'Skills Loaded' },
  { id: 'verifier', label: 'Verifier' },
];
const GATES: Array<{ name: LatestVerification['gates'][number]['name']; title: string; what: string }> = [
  { name: 'SCHEMA', title: 'Schema', what: 'Cartridge matches the SimulationCartridge contract.' },
  { name: 'ASSET_INTEGRITY', title: 'Assets & secret refs', what: 'Every room, prop, rig and secretRef exists.' },
  { name: 'PII_RESCAN', title: 'Zero-PII re-scan', what: 'No raw name, email, host or key slipped into the build.' },
  { name: 'DAG_VERIFIER', title: 'Task graph', what: 'Checks dependencies, actions, Jira issues, files and reviewers.' },
  { name: 'BRAIN_3D_PROBE', title: 'Brain-to-3D probe', what: 'Prompt caps hold and one live call maps onto a real animation.' },
];
const POLL_MS = 3000;

interface Props {
  state: WorkspaceState;
  navigate: (p: Page) => void;
  onFeed: (feed: FeedEvent[], latest: LatestVerification | null) => void;
}

function kindIcon(e: FeedEvent) {
  if (e.status === 'error') return <AlertCircle size={22} color="var(--status-critical-border)" />;
  if (e.status === 'warn') return <AlertTriangle size={22} color="var(--status-warning-border)" />;
  if (e.kind === 'verifier' && e.status === 'ok') return <CheckCircle size={22} color="var(--status-safe-border)" />;
  if (e.kind === 'mcp_call') return <Wrench size={22} />;
  if (e.kind === 'skill_loaded') return <BookOpen size={22} />;
  if (e.kind === 'verifier') return <ShieldCheck size={22} />;
  if (e.kind === 'player') return <User size={22} />;
  if (e.kind === 'system') return <Cog size={22} />;
  return <Info size={22} />;
}
const KIND_LABEL: Record<string, string> = { mcp_call: 'MCP call', skill_loaded: 'Skill loaded', verifier: 'Verifier', system: 'System', player: 'Player' };

export function ExecutionFeedView({ state, navigate, onFeed }: Props) {
  const [feed, setFeed] = useState<FeedEvent[]>(state.feed);
  const [verified, setLatest] = useState<LatestVerification | null>(state.latestVerification);
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [pollError, setPollError] = useState(false);

  // Sequential polling (never two calls in flight) that pauses while the tab is hidden.
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (!document.hidden) {
        try {
          const r = await call<{ feed: FeedEvent[]; latestVerification: LatestVerification | null }>('listExecutionFeed');
          if (!live) return;
          setFeed(r.feed);
          setLatest(r.latestVerification);
          setPollError(false);
          onFeed(r.feed, r.latestVerification);
        } catch {
          if (live) setPollError(true);
        }
      }
      if (live) timer = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return feed.filter((e) => (filter === 'all' || e.kind === filter) && (!needle || `${e.draftId ?? ''} ${e.title} ${e.detail ?? ''}`.toLowerCase().includes(needle)));
  }, [feed, filter, q]);

  const newest = feed.find(e => e.draftId);
  const currentId = newest?.draftId ?? verified?.draftId;
  const latest = verified?.draftId === currentId && (!newest || newest.kind === 'verifier' || newest.ts <= (verified?.at ?? 0)) ? verified : null;
  const working = !!newest && Date.now() - newest.ts < 20_000 && newest.kind !== 'verifier' && newest.kind !== 'player';
  const status = newest?.status === 'error' && !latest
    ? { cls: 'waiting', title: newest.title, detail: newest.detail ?? 'Review the latest draft errors and retry.' }
    : working
    ? { cls: 'busy', title: 'Agent is working', detail: newest!.title }
    : latest?.status === 'PASS'
      ? { cls: 'ready', title: 'Ready to play', detail: `Last build passed all 5 gates ${timeAgo(latest.at)}.` }
      : latest?.status === 'FAILED'
        ? { cls: 'waiting', title: 'Build needs fixes', detail: `${latest.errors.length} error(s) in ${latest.gates.filter((g) => g.status === 'FAIL').map((g) => g.name.replace(/_/g, ' ')).join(', ')}. The agent gets the whole list in one payload.` }
        : { cls: '', title: 'Waiting for a build', detail: 'Select Jira issues on Intake, or paste the MCP prompt into your agent.' };

  const sinceBuild = feed.filter(e => e.draftId === currentId);
  const mcpCalls = sinceBuild.filter((e) => e.kind === 'mcp_call').length;
  const skills = sinceBuild.filter((e) => e.kind === 'skill_loaded').length;
  const errors = sinceBuild.filter((e) => e.status === 'error').length;
  const gatesPassed = latest ? latest.gates.filter((g) => g.status === 'PASS').length : 0;

  return (
    <div className="page-container" id="feed-page">
      <div className="inline" style={{ justifyContent: 'space-between', marginBottom: 20 }}>
        <h1 className="page-title" style={{ margin: 0 }}>Execution Feed</h1>
        <span className="text-tertiary" aria-live="polite">{pollError ? 'Reconnecting…' : `Live · refreshes every ${POLL_MS / 1000} s`}</span>
      </div>

      <div className="home-cards" style={{ marginBottom: 8 }}>
        <section className={`action-banner ${status.cls}`} id="status-card" aria-live="polite" aria-labelledby="status-title">
          <div className="banner-content" style={{ flex: 1, minWidth: 260 }}>
            <h4 id="status-title">{status.title}</h4>
            <p>{status.detail}</p>
            {latest?.probe && (
              <p className="text-tertiary" style={{ marginTop: 4 }}>
                Probe: {latest.probe.connectivityMode.replace(/_/g, ' ')}
                {latest.probe.model ? ` · ${latest.probe.model}` : ''}
                {latest.probe.latencyMs !== undefined ? ` · ${latest.probe.latencyMs} ms` : ''}
                {latest.probe.failedOver ? ' · failed over to the backup key' : ''}
              </p>
            )}
          </div>
          {latest?.status === 'PASS' && (
            <button className="btn-clay" onClick={() => navigate('stage')}>
              Play it <ArrowRight size={15} />
            </button>
          )}
          {!latest && (
            <button className="btn-clay" onClick={() => navigate('intake')}>
              Start on Intake <ArrowRight size={15} />
            </button>
          )}
        </section>
        <section id="tldr" aria-labelledby="tldr-title">
          <h3 id="tldr-title" className="section-title" style={{ marginTop: 0 }}>TL;DR</h3>
          <div className="stat-grid">
            <div className={`stat-card ${errors ? 'critical' : ''}`}>
              <div className="stat-num">{errors}</div>
              <div className="stat-lbl">Errors</div>
            </div>
            <div className="stat-card">
              <div className="stat-num">{mcpCalls + skills}</div>
              <div className="stat-lbl">Tool calls &amp; skills</div>
            </div>
            <div className={`stat-card ${gatesPassed === 5 ? 'resolved' : ''}`}>
              <div className="stat-num">{gatesPassed}/5</div>
              <div className="stat-lbl">Gates passed</div>
            </div>
          </div>
        </section>
      </div>

      <section id="gate-checklist" aria-labelledby="gates-title">
        <h3 id="gates-title" className="section-title" style={{ marginTop: 0 }}>5-gate verification</h3>
        <div className="gate-list">
          {GATES.map((g, i) => {
            const st = latest?.gates.find((x) => x.name === g.name);
            const errs = latest?.errors.filter((e) => e.gate === g.name) ?? [];
            return (
              <div key={g.name} className={`gate-row ${st?.status === 'PASS' ? 'pass' : st?.status === 'FAIL' ? 'fail' : 'idle'}`}>
                <span className="gate-num">{i + 1}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="inline" style={{ gap: 8 }}>
                    <strong>{g.title}</strong>
                    {st ? (
                      st.status === 'PASS' ? (
                        <Pill kind="pass" label="Pass" />
                      ) : st.status === 'SKIPPED' ? (
                        <Pill kind="info" label="Skipped" />
                      ) : (
                        <Pill kind="fail" label={`${st.errorCount} error${st.errorCount === 1 ? '' : 's'}`} />
                      )
                    ) : (
                      <Pill kind="info" label="Not run" />
                    )}
                  </div>
                  <p className="text-tertiary" style={{ marginTop: 2 }}>{g.what}</p>
                  {errs.length > 0 && (
                    <details style={{ marginTop: 4 }}>
                      <summary>Batched errors ({errs.length})</summary>
                      {errs.slice(0, 20).map((e, k) => (
                        <div key={k} className="details-body">
                          <code>{e.path}</code> <span className="roadmap-chip">{e.code}</span> {e.fix}
                        </div>
                      ))}
                    </details>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="inline" style={{ justifyContent: 'space-between', marginTop: 24, marginBottom: 12 }}>
        <h3 className="section-title" style={{ margin: 0 }}>Timeline</h3>
        <div className="inline">
          <div className="segmented" role="radiogroup" aria-label="Filter timeline">
            {FILTERS.map((f) => (
              <button key={f.id} role="radio" aria-checked={filter === f.id} className={filter === f.id ? 'active' : ''} onClick={() => setFilter(f.id)}>
                {f.label}
              </button>
            ))}
          </div>
          <label className="search-box">
            <Search size={14} aria-hidden />
            <span className="sr-only">Search the timeline</span>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" />
          </label>
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="empty-state">{feed.length ? 'Nothing matches this filter.' : 'No activity yet. Tool calls, loaded skills and verifier runs appear here as they happen.'}</div>
      ) : (
        <div className="stack" role="list">
          {shown.slice(0, 120).map((e) => (
            <div key={e.id} role="listitem" className="feed-item">
              <div style={{ marginTop: 2 }}>{kindIcon(e)}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="inline" style={{ gap: 10, marginBottom: 4 }}>
                  <Pill kind={e.status === 'error' ? 'critical' : e.status === 'warn' ? 'warning' : e.status === 'ok' ? 'resolved' : 'info'} label={KIND_LABEL[e.kind] ?? e.kind} />
                  <strong className="feed-title">{e.title}</strong>
                </div>
                {e.detail && <p className="feed-detail">{e.detail}</p>}
                <span className="text-tertiary">
                  {timeAgo(e.ts)}
                  {e.tokens ? ` · ~${e.tokens.toLocaleString()} tokens` : ''}
                  {e.draftId ? ` · ${e.draftId}` : ''}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
