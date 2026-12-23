import { useCallback, useEffect, useRef, useState } from 'react';
import { Sidebar, PAGES, safeGet, safeSet, type Page, type Theme } from './components/Sidebar';
import { Tour, TOUR } from './components/Tour';
import { inForge, call, getContext } from './api';
import type { FeedEvent, LatestVerification, ScrubView, WorkspaceState } from './types';
import { IntakeView } from './views/IntakeView';
import { PrivacyTokenView } from './views/PrivacyTokenView';
import { ExecutionFeedView } from './views/ExecutionFeedView';
import { CatalogVaultView } from './views/CatalogVaultView';
import { SimulationStage } from './views/SimulationStage';
import { ManualView } from './views/ManualView';

const THEME_KEY = 'careerforge_theme';
const FEED_SEEN_KEY = 'careerforge_feed_seen';
const PLAYED_KEY = 'careerforge_played';
const STATE_POLL_MS = 8000;

function initialPage(): Page {
  if (!inForge) return 'stage';
  const h = window.location.hash.slice(1) as Page;
  return PAGES.includes(h) ? h : 'intake';
}

export function App() {
  const [page, setPage] = useState<Page>(initialPage);
  const [theme, setTheme] = useState<Theme>(() => {
    const t = safeGet(THEME_KEY) as Theme | null;
    return t && ['system', 'bright', 'dark'].includes(t) ? t : 'bright';
  });
  const [collapsed, setCollapsed] = useState(false);
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scrub, setScrub] = useState<ScrubView | null>(null);
  const [requested, setRequested] = useState<string | null>(null);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [feedSeen, setFeedSeen] = useState<number>(() => Number(safeGet(FEED_SEEN_KEY) ?? 0));
  const [played, setPlayed] = useState<string[]>(() => {
    try {
      return JSON.parse(safeGet(PLAYED_KEY) ?? '[]') as string[];
    } catch {
      return [];
    }
  });
  const issuePanelRouted = useRef(false);

  // Theme: data-theme on <html>, "system" follows prefers-color-scheme.
  useEffect(() => {
    safeSet(THEME_KEY, theme);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => document.documentElement.setAttribute('data-theme', theme === 'dark' || (theme === 'system' && mq.matches) ? 'dark' : 'light');
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);

  useEffect(() => {
    if (window.location.hash.slice(1) !== page) history.replaceState(null, '', `#${page}`);
  }, [page]);

  // Responses can arrive out of order (resolver calls take up to ~20 s); only the newest wins.
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const s = await call<WorkspaceState>('getWorkspaceState');
      if (mine !== seq.current) return;
      setState(s);
      setError(null);
    } catch (e) {
      if (mine === seq.current) setError((e as Error).message || 'Could not load CareerForge.');
    }
  }, []);

  // Sequential polling: the next poll starts only after the previous one finished, and pauses
  // while the tab is hidden or a simulation is being played.
  const pausePoll = useRef(false);
  pausePoll.current = page === 'stage';
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      if (!alive) return;
      if (!document.hidden && !pausePoll.current) await refresh();
      if (alive) timer = setTimeout(loop, STATE_POLL_MS);
    };
    void refresh().finally(() => {
      if (alive) timer = setTimeout(loop, STATE_POLL_MS);
    });
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [refresh]);

  // Issue panel: open the simulation built from this issue, or the launcher.
  useEffect(() => {
    if (!state || issuePanelRouted.current || state.module !== 'jira:issuePanel') return;
    issuePanelRouted.current = true;
    setPage('stage');
    const match = state.cartridges.find((c) => c.origin === 'compiled' && state.issueKey && c.sourceIssueKeys.includes(state.issueKey));
    if (match) setRequested(match.id);
  }, [state]);

  // Resolve the Forge context early so the bridge is warm before the first resolver call.
  useEffect(() => {
    void getContext();
  }, []);

  useEffect(() => {
    if (page !== 'feed' || !state) return;
    const newest = state.feed[0]?.ts ?? 0;
    if (newest > feedSeen) {
      setFeedSeen(newest);
      safeSet(FEED_SEEN_KEY, String(newest));
    }
  }, [page, state, feedSeen]);

  const onFeed = useCallback((feed: FeedEvent[], latest: LatestVerification | null) => {
    setState((s) => (s ? { ...s, feed: feed.slice(0, 40), latestVerification: latest } : s));
  }, []);

  const play = useCallback((cartridgeId: string) => {
    setRequested(cartridgeId);
    setPage('stage');
    setPlayed((p) => {
      const next = [...new Set([...p, cartridgeId])].slice(-100);
      safeSet(PLAYED_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const feedBadge = state ? state.feed.filter((e) => e.ts > feedSeen && e.kind !== 'player').length : 0;
  const feedCritical = !!state && (state.latestVerification?.status === 'FAILED' || state.feed.some((e) => e.ts > feedSeen && e.status === 'error'));
  const stageBadge = state ? state.cartridges.filter((c) => c.origin === 'compiled' && !played.includes(c.id)).length : 0;
  const vaultBadge = state ? (state.vault.availableKeys.some((k) => (k.provider === 'gemini' || k.provider === 'openai') && k.configured) ? 0 : 1) : 0;
  const issuePanel = state?.module === 'jira:issuePanel';

  const views = state && (
    <>
      {page === 'intake' && <IntakeView state={state} refresh={refresh} navigate={setPage} scrub={scrub} setScrub={setScrub} onPlay={play} />}
      {page === 'privacy' && <PrivacyTokenView state={state} scrub={scrub} navigate={setPage} />}
      {page === 'feed' && <ExecutionFeedView state={state} navigate={setPage} onFeed={onFeed} />}
      {page === 'vault' && <CatalogVaultView state={state} refresh={refresh} />}
      {page === 'stage' && <SimulationStage state={state} refresh={refresh} requested={requested} onConsumed={() => setRequested(null)} defaultIssueKey={state.issueKey} />}
      {page === 'manual' && <ManualView onStartTour={() => setTourStep(0)} />}
    </>
  );

  if (issuePanel && state) {
    return (
      <div className="app-shell issue-panel-shell" id="app-shell">
        <main className="main-viewport" role="main" id="main-viewport">
          <SimulationStage state={state} refresh={refresh} requested={requested} onConsumed={() => setRequested(null)} defaultIssueKey={state.issueKey} />
        </main>
      </div>
    );
  }

  return (
    <div className={`app-shell ${collapsed ? 'sidebar-collapsed' : ''}`} id="app-shell">
      <Sidebar page={page} onNavigate={setPage} feedBadge={feedBadge} feedCritical={feedCritical} stageBadge={stageBadge} vaultBadge={vaultBadge} theme={theme} onTheme={setTheme} collapsed={collapsed} onToggleCollapse={() => setCollapsed((c) => !c)} />
      <main className="main-viewport" role="main" id="main-viewport" style={page === 'manual' || page === 'intake' ? { position: 'relative' } : undefined}>
        {error && !state && (
          <div className="page-container">
            <div className="alert-box info" role="status">{error}</div>
          </div>
        )}
        {!error && !state && (
          <div className="page-container">
            <div className="alert-box info" role="status">Loading CareerForge…</div>
          </div>
        )}
        {state && error && (
          <div className="page-container">
            <div className="alert-box warn" role="status">Connection to Jira was interrupted. Retrying…</div>
          </div>
        )}
        {views}
      </main>
      {tourStep !== null && <Tour step={tourStep} onPage={setPage} onNext={() => setTourStep((s) => (s === null || s >= TOUR.length - 1 ? null : s + 1))} onCancel={() => setTourStep(null)} />}
    </div>
  );
}
