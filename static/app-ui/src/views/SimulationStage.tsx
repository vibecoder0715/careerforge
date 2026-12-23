import { brain, importCartridge } from '../localBackend';
import { Component, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Camera, Play, ArrowLeft, Clock, Eye, User as UserIcon, Volume2, VolumeX, Flag, Monitor, MessageSquare, Send, Mic, MicOff, X, CheckCircle2, Circle, ChevronDown, ChevronUp, BellRing, Sparkles } from 'lucide-react';
import { toDisplaySpans } from '@shared/inobCore';
import { contrastText, paletteForDomain } from '@shared/colorPalette';
import { call, inForge } from '../api';
import type { CartridgeIndexEntry, InobCharacter, OsAppId, Scorecard, SimulationCartridge, WorkspaceState } from '../types';
import { Banner, Spans } from '../components/ui';
import { SimStore, useSim } from '../os/vfsStore';
import { OSDesktopShell } from '../os/OSDesktopShell';
import { ThreeOfficeStage, type NpcVisual, type StageStatus } from '../engine3d/ThreeOfficeStage';
import type { ScreenContent } from '../engine3d/screenTexture';
import { InobAdapter } from '../engine3d/inobAdapter';
import { startListening, speechRecognitionSupported, stopSpeaking, type Listener } from '../engine3d/voice';
import { currentTask, hintFor, useTaskProgress } from '../evaluator/deterministicRunner';
import { ScorecardModal } from '../evaluator/ScorecardModal';

interface Props {
  state: WorkspaceState;
  refresh: () => void;
  requested: string | null;
  onConsumed: () => void;
  defaultIssueKey: string | null;
}

export const npcName = (n: Pick<InobCharacter, 'aliasName'>) => n.aliasName.split(/\s+[—–-]\s+/)[0] ?? n.aliasName;
const fmt = (s: number) => `${Math.floor(s / 60).toString().padStart(2, '0')}:${Math.floor(s % 60).toString().padStart(2, '0')}`;

/** Launcher + full-viewport playable stage. */
export function SimulationStage({ state, refresh, requested, onConsumed, defaultIssueKey }: Props) {
  const [cartridge, setCartridge] = useState<SimulationCartridge | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const open = useCallback(async (id: string) => {
    setLoading(id);
    setErr(null);
    try {
      setCartridge(await call<SimulationCartridge>('getCartridge', { cartridgeId: id }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(null);
    }
  }, []);

  useEffect(() => {
    if (requested) {
      void open(requested);
      onConsumed();
    }
  }, [requested]); // eslint-disable-line react-hooks/exhaustive-deps

  if (cartridge) return <PlaySession cartridge={cartridge} defaultIssueKey={defaultIssueKey} onExit={() => (setCartridge(null), refresh())} />;

  const issueKey = state.module === 'jira:issuePanel' ? state.issueKey : null;
  const groups: Array<{ id: string; title: string; items: CartridgeIndexEntry[]; empty: string }> = [
    ...(issueKey ? [{ id: 'issue', title: `Built from ${issueKey}`, items: state.cartridges.filter((c) => c.sourceIssueKeys.includes(issueKey)), empty: 'No simulation uses this issue yet. Open CareerForge Studio from the project bar to build one from your Jira work.' }] : []),
    {
      id: 'compiled',
      title: inForge ? 'Built from your Jira' : 'Practice library',
      items: state.cartridges.filter((c) => !inForge || c.origin === 'compiled'),
      empty: 'No simulations built yet. Select Jira issues on Intake and click Build simulation, or connect your coding agent via MCP to generate one.',
    },
  ];
  return (
    <div className="page-container" id="stage-page">
      <h1 className="page-title">Simulations</h1>
      {err && <Banner kind="error">{err}</Banner>}
      {!inForge && <p className="hint">{brain === 'local' ? 'Local AI dialogue and evaluation' : brain === 'forge' ? 'Forge OAuth AI dialogue and practice evaluation' : 'Live AI required for dialogue and scoring: start `npm run play -- local` or `npm run play -- forge` (or play inside Jira).'}</p>}
      {!inForge && <label>Open verified cartridge JSON <input type="file" accept=".json" onChange={async e => {
        const file = e.target.files?.[0];
        if (!file) return;
        e.target.value = '';
        try {
          if (file.size > 1024000) throw new Error('Choose a cartridge under 1 MB.');
          const data = JSON.parse(await file.text());
          setCartridge(importCartridge(data.cartridge ?? data));
          setErr('');
        } catch { setErr('Choose a valid CareerForge cartridge exported after verification.'); }
      }} /></label>}
      <div id="sim-launcher">
        {groups.map((g, gi) => (
          <section key={g.id} aria-labelledby={`grp-${g.id}`}>
            <h3 id={`grp-${g.id}`} className="section-title" style={gi === 0 ? { marginTop: 0 } : undefined}>
              {g.title} <span className="text-tertiary">({g.items.length})</span>
            </h3>
            {g.items.length === 0 ? (
              <div className="empty-state">{g.empty}</div>
            ) : (
              <div className="stack">
                {g.items.map((c) => {
                  const pal = c.colorPalette ?? paletteForDomain(c.domainPack, c.id);
                  return (
                    <div key={c.id} className="row-card launcher-row" style={{ borderLeft: `5px solid ${pal.primary}` }}>
                      <div style={{ minWidth: 0 }}>
                        <div className="launcher-title-row">
                          <strong>{c.title}</strong>
                          <span className="palette-dots" aria-hidden="true">
                            <span style={{ background: pal.primary }} />
                            <span style={{ background: pal.secondary }} />
                            <span style={{ background: pal.accent }} />
                          </span>
                        </div>
                        <p>
                          <span className="domain-pill" style={{ background: `${pal.secondary}22`, borderColor: pal.secondary, color: pal.secondary }}>{c.domainPack}</span>{' '}
                          · {c.skin} · {c.roomGlbId.replace(/_v\d+$/, '').replace(/_/g, ' ')}
                          {c.sourceIssueKeys.length ? ` · from ${c.sourceIssueKeys.slice(0, 3).join(', ')}${c.sourceIssueKeys.length > 3 ? '…' : ''}` : ''}
                          {c.gradingMode === 'SUPPORTIVE_PERMISSIVE' ? ' · supportive coaching' : ''}
                        </p>
                      </div>
                      <button
                        className="btn-clay launcher-play"
                        onClick={() => open(c.id)}
                        disabled={!!loading}
                        id={`play-${g.id}-${c.id}`}
                        style={{ backgroundColor: pal.primary, borderColor: pal.primary, color: contrastText(pal.primary) }}
                      >
                        <Play size={15} /> {loading === c.id ? 'Opening…' : 'Play'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

function PlaySession({ cartridge, defaultIssueKey, onExit }: { cartridge: SimulationCartridge; defaultIssueKey: string | null; onExit: () => void }) {
  const [attempt, setAttempt] = useState(1);
  const store = useMemo(() => new SimStore(cartridge), [cartridge, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  const adapter = useMemo(() => new InobAdapter(store, cartridge), [store, cartridge]);
  const [scorecard, setScorecard] = useState<Scorecard | null>(null);
  const [sessionWarn, setSessionWarn] = useState(false);
  const session = useRef<Promise<string | null>>(Promise.resolve(null));

  useEffect(() => {
    let active = true;
    setSessionWarn(false);
    // Bind triggers before the first OS event so a sim:started trigger is not missed.
    adapter.start();
    store.start();
    // Opens the server play session that evaluateAttempt grades (retries once on transient failure).
    const startSession = async (): Promise<string | null> => {
      if (!inForge) return null;
      const attemptOnce = () =>
        call<{ sessionId?: string } | boolean>('logPlayerEvent', { cartridgeId: cartridge.id })
          .then((r) => (r && typeof r === 'object' && typeof r.sessionId === 'string' ? r.sessionId : null))
          .catch(() => null);
      const first = await attemptOnce();
      if (first || !active) return first;
      await new Promise((r) => setTimeout(r, 1500));
      if (!active) return null;
      const second = await attemptOnce();
      if (!second && active) setSessionWarn(true);
      return second;
    };
    session.current = startSession();
    return () => {
      active = false;
      adapter.stop();
    };
  }, [store, adapter, cartridge.id]);

  // Once scored, colleagues stop talking and pending replies are dropped.
  useEffect(() => {
    if (scorecard) adapter.stop();
  }, [scorecard, adapter]);

  return (
    <StageErrorBoundary onExit={onExit}>
      <PlayStage key={attempt} cartridge={cartridge} store={store} adapter={adapter} onExit={onExit} onScored={setScorecard} paused={!!scorecard} session={session} sessionWarn={sessionWarn} />
      {scorecard && (
        <ScorecardModal
          scorecard={scorecard}
          cartridge={cartridge}
          defaultIssueKey={defaultIssueKey}
          onClose={() => {
            setScorecard(null);
            onExit();
          }}
          onRetry={() => {
            setScorecard(null);
            setAttempt((a) => a + 1);
          }}
        />
      )}
    </StageErrorBoundary>
  );
}

/** A crash inside the 3D/OS tree returns to the launcher instead of blanking the Jira iframe. */
class StageErrorBoundary extends Component<{ onExit: () => void; children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) {
    return { error: String((e as Error)?.message ?? e).slice(0, 200) };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="sim-fullscreen stage-crash" role="alert">
        <div className="stage-webgl-fallback">
          <p>The simulation stopped unexpectedly: {this.state.error}</p>
          <button className="btn-clay" onClick={this.props.onExit}>
            Back to simulations
          </button>
        </div>
      </div>
    );
  }
}

interface StageProps {
  cartridge: SimulationCartridge;
  store: SimStore;
  adapter: InobAdapter;
  onExit: () => void;
  onScored: (s: Scorecard) => void;
  paused: boolean;
  /** Server play session for this attempt (from logPlayerEvent); evaluateAttempt needs it. */
  session: { current: Promise<string | null> };
  sessionWarn: boolean;
}

function PlayStage({ cartridge, store, adapter, onExit, onScored, paused, session, sessionWarn }: StageProps) {
  const [viewMode, setViewMode] = useState<'first' | 'third'>('third');
  const [osOpen, setOsOpen] = useState(false);
  // The desktop stays mounted once opened so unsaved edits, terminal history and the camera survive leaving it.
  const [osMounted, setOsMounted] = useState(false);
  const [launch, setLaunch] = useState<{ app: OsAppId; arg?: string; nonce: number } | null>(null);
  const [chatNpc, setChatNpc] = useState<string | null>(null);
  const [prox, setProx] = useState<{ npcId: string | null; workstation: boolean }>({ npcId: null, workstation: false });
  const [status, setStatus] = useState<StageStatus>({ state: 'loading', missing: [] });
  const [speaking, setSpeaking] = useState<string | null>(null);
  const [thinking, setThinking] = useState<string | null>(null);
  const [subtitle, setSubtitle] = useState<{ npcId: string; display: ReturnType<typeof toDisplaySpans> } | null>(null);
  const [actions, setActions] = useState<Record<string, { action: string; nonce: number }>>({});
  const [slide, setSlide] = useState<{ heading: string; bullets: string[]; index: number; total: number; title: string } | null>(null);
  const [muted, setMuted] = useState(false);
  const [capture, setCapture] = useState(0);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const [hudOpen, setHudOpen] = useState(false);
  const [ending, setEnding] = useState(false);
  const [endError, setEndError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const moods = useSim(store, (s) => s.npcMoods);
  const toasts = useSim(store, (s) => s.toasts);
  const activeTitle = useSim(store, (s) => s.activeTitle);
  const mail = useSim(store, (s) => s.mail);
  const startedAt = useSim(store, (s) => s.startedAt);
  const l1 = useTaskProgress(store, cartridge);
  const task = currentTask(cartridge, l1);
  const [notice, setNotice] = useState('');
  const lastDone = useRef<string[]>([]);
  useEffect(() => {
    const added = l1.perTask.filter(t => t.passed && !lastDone.current.includes(t.id));
    lastDone.current = l1.passedTasks;
    if (added.length) setNotice('✓ ' + added.map(t => t.title).join(' · '));
  }, [l1]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3400);
    return () => clearTimeout(timer);
  }, [notice]);
  const subtitleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    adapter.muted = muted;
    if (muted) stopSpeaking();
  }, [adapter, muted]);

  useEffect(() => {
    const unbind = adapter.on((e) => {
      if (e.type === 'speech_start') setSpeaking(e.npcId);
      else if (e.type === 'speech_end') {
        setSpeaking((s) => (s === e.npcId ? null : s));
        if (subtitleTimer.current) clearTimeout(subtitleTimer.current);
        subtitleTimer.current = setTimeout(() => setSubtitle(null), 2200);
      } else if (e.type === 'subtitle') {
        if (subtitleTimer.current) clearTimeout(subtitleTimer.current);
        setSubtitle({ npcId: e.npcId, display: e.display });
      } else if (e.type === 'thinking') setThinking((t) => (e.active ? e.npcId : t === e.npcId ? null : t));
      else if (e.type === 'ai_tag') {
        setActions((a) => ({ ...a, [e.npcId]: { action: e.action, nonce: (a[e.npcId]?.nonce ?? 0) + 1 } }));
        if (e.action === 'wave') {
          if (waveTimer.current) clearTimeout(waveTimer.current);
          waveTimer.current = setTimeout(() => setActions((a) => (a[e.npcId]?.action === 'wave' ? { ...a, [e.npcId]: { action: 'idle', nonce: a[e.npcId]!.nonce + 1 } } : a)), 2400);
        }
      }
    });
    return () => {
      unbind();
      if (subtitleTimer.current) clearTimeout(subtitleTimer.current);
      if (waveTimer.current) clearTimeout(waveTimer.current);
    };
  }, [adapter]);

  const npcVisuals = useMemo(() => {
    const out: Record<string, NpcVisual> = {};
    for (const n of cartridge.inobCharacters) out[n.id] = { mood: moods[n.id] ?? n.initialMood, speaking: speaking === n.id, action: actions[n.id]?.action, actionNonce: actions[n.id]?.nonce };
    return out;
  }, [cartridge, moods, speaking, actions]);

  const palette = useMemo(() => cartridge.world.colorPalette ?? paletteForDomain(cartridge.domainPack, cartridge.id), [cartridge]);
  const screenPalette = useMemo(() => ({ primary: palette.primary, secondary: palette.secondary, accent: palette.accent }), [palette]);
  const stageVars = useMemo(
    () =>
      ({
        '--sim-primary': palette.primary,
        '--sim-secondary': palette.secondary,
        '--sim-accent': palette.accent,
        '--sim-primary-fg': contrastText(palette.primary),
        '--sim-accent-fg': contrastText(palette.accent),
      }) as CSSProperties,
    [palette],
  );

  const unread = mail.filter((m) => m.folder === 'inbox' && m.unread).length;
  const key = task?.completionPredicate.stateKey ?? '';
  const path = key.startsWith('vfs:') ? key.slice(4) : undefined;
  const target = path ? (/\.csv$/i.test(path) ? 'sheet' : 'docs') : key.split(':')[0];
  const taskApp = cartridge.osProfile.enabledApps.find(app => app === target);
  const station = target === 'inob' ? 'Colleague' : taskApp === 'mini_jira' ? 'Board' : taskApp ?? 'Workstation';
  const screen: ScreenContent = useMemo(() => {
    if (slide && osOpen) return { kind: 'slide', deckTitle: slide.title, heading: slide.heading, bullets: slide.bullets, index: slide.index, total: slide.total, palette: screenPalette };
    if (osOpen) return { kind: 'desktop', skin: cartridge.osProfile.skin, title: activeTitle, lines: [`${unread} unread email${unread === 1 ? '' : 's'}`, task ? `Now: ${task.title}` : 'All tasks complete', `${l1.passedTasks.length} of ${cartridge.tasks.length} tasks done`], palette: screenPalette };
    if (task) return { kind: 'task', title: task.title, station, instruction: task.gherkin.when || hintFor(task),
      done: l1.passedTasks.length, total: cartridge.tasks.length, palette: screenPalette };
    return { kind: 'idle', label: 'Shift complete', palette: screenPalette };
  }, [slide, osOpen, activeTitle, unread, task?.id, l1.passedTasks.length, cartridge, screenPalette]); // eslint-disable-line react-hooks/exhaustive-deps

  const openOs = useCallback((app?: OsAppId, arg?: string) => {
    setOsOpen(true);
    setOsMounted(true);
    setChatNpc(null);
    // Clear the launch request when none is given, so reopening does not replay an old app.
    setLaunch(app ? { app, arg, nonce: Date.now() } : null);
  }, []);
  const talkTo = useCallback((npcId: string) => {
    setOsOpen(false);
    setChatNpc(npcId);
  }, []);
  const onSlide = useCallback((s: { heading: string; bullets: string[] } | null, index: number, total: number, title: string) => setSlide(s ? { ...s, index, total, title } : null), []);

  // Keyboard: T = talk to nearest colleague, F = use workstation, V = switch view, Esc = close panel.
  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t as HTMLElement | null)?.isContentEditable;
    const onKey = (e: KeyboardEvent) => {
      if (paused || ending || typing(e.target)) return;
      if (e.key === 'Escape') {
        if (snapshot !== null) setSnapshot(null);
        else if (chatNpc) setChatNpc(null);
        else if (osOpen) setOsOpen(false);
        return;
      }
      if (snapshot !== null) return;
      // While a conversation or the desktop is open, T/F/V belong to that panel.
      if (osOpen || chatNpc) return;
      if (e.code === 'KeyT' && prox.npcId) {
        e.preventDefault();
        talkTo(prox.npcId);
      } else if (e.code === 'KeyF' && prox.workstation) {
        e.preventDefault();
        openOs();
      } else if (e.code === 'KeyV') setViewMode((v) => (v === 'first' ? 'third' : 'first'));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [snapshot, paused, ending, chatNpc, osOpen, prox, talkTo, openOs]);

  const elapsed = Math.max(0, (now - startedAt) / 1000);

  async function endShift() {
    if (ending) return;
    setEnding(true);
    setEndError(null);
    setOsOpen(false);
    setChatNpc(null);
    adapter.interrupt();
    try {
      const s = store.getState();
      // stateMap already holds full file contents; the log only needs short values (status
      // transitions), which keeps the payload small on long shifts.
      // The server grades the last 500 events. Keep the first occurrence of every event name too,
      // so an early trigger (e.g. a file saved at minute 1) is never cut off on a long shift. The
      // store tracks these separately because its own event log is trimmed to 800 entries.
      const head = store.firstOccurrences().slice(0, 60);
      const tail = s.eventLog.slice(-(500 - head.length)).filter((e) => !head.includes(e));
      const eventLog = [...head, ...tail].sort((a, b) => a.ts - b.ts);
      const sessionId = await session.current;
      if (inForge && !sessionId) throw new Error('This shift could not be registered with Jira, so it cannot be scored. Go back to the office and start the simulation again.');
      const mailSent = s.mail
        .filter((m) => m.folder === 'sent')
        .slice(0, 30)
        .map((m) => ({ to: m.to, subject: m.subject, body: m.body, inReplyTo: m.inReplyTo, ts: m.ts }));
      const ticketComments = s.tickets
        .flatMap((t) => t.comments.map((c) => ({ key: t.key, status: t.status, author: c.author, text: c.text, ts: c.ts })))
        .slice(-50);
      const card = await call<Scorecard>('evaluateAttempt', {
        cartridgeId: cartridge.id,
        sessionId,
        stateMap: s.stateMap,
        eventLog,
        transcript: s.presenter.transcript,
        dialogue: s.dialogue.map((d) => ({ speaker: d.speaker, npcId: d.npcId, text: d.text, source: d.source })),
        mailSent,
        ticketComments,
        durationSec: Math.round(elapsed),
      });
      onScored(card);
    } catch (e) {
      setEndError((e as Error).message);
    } finally {
      setEnding(false);
    }
  }

  const proxNpc = prox.npcId ? cartridge.inobCharacters.find((n) => n.id === prox.npcId) : undefined;
  const subNpc = subtitle ? cartridge.inobCharacters.find((n) => n.id === subtitle.npcId) : undefined;

  return (
    <div className="sim-fullscreen" role="application" aria-label={`Simulation: ${cartridge.title}`} style={stageVars}>
      <ThreeOfficeStage
        cartridge={cartridge}
        viewMode={viewMode}
        screen={screen}
        capture={capture}
        onCapture={setSnapshot}
        npcVisuals={npcVisuals}
        controlsLocked={osOpen || paused || ending || snapshot !== null}
        onNpcClick={talkTo}
        onWorkstation={() => openOs()}
        onScreen={() => {
          const contact = cartridge.inobCharacters.find(n => key.startsWith('inob:' + n.id + '.'));
          if (contact) talkTo(contact.id);
          else if (task) openOs(taskApp, path);
          else setHudOpen(true);
        }}
        onProximity={setProx}
        onStatus={setStatus}
      />

      {status.state === 'loading' && (
        <div className="stage-loading" role="status">
          <div className="os-boot-ring" />
          <p>Setting up the workplace…</p>
        </div>
      )}
      {status.state === 'streaming' && (
        <div className="stage-streaming" role="status">
          <span className="os-boot-ring" /> Colleagues are arriving…
        </div>
      )}

      {snapshot !== null && <dialog open className="scene-capture" aria-label="Review room screenshot">
        {snapshot ? <img src={snapshot} alt="Captured workplace" /> : <p>Unable to capture this view.</p>}
        {snapshot && <a className="btn-outlined" download="careerforge-room.png" href={snapshot}>Save PNG</a>}
        <button className="btn-clay" autoFocus onClick={() => setSnapshot(null)}>Close</button>
      </dialog>}
      <div className="hud-top">
        <div className="hud-card hud-tasks">
          <div className="hud-head">
            <button className="btn-text hud-exit" onClick={onExit} disabled={ending} aria-label="Leave simulation">
              <ArrowLeft size={16} />
            </button>
            <div style={{ minWidth: 0, flex: 1 }}>
              <strong className="hud-title" title={cartridge.title}>{hudOpen ? cartridge.title : task ? station + ' · ' + task.title.split(/\s+/).slice(0, 5).join(' ') : 'Shift complete'}</strong>
              <div className="hud-sub">
                <Clock size={12} /> {fmt(elapsed)} · {l1.passedTasks.length}/{cartridge.tasks.length} tasks · {l1.deterministicScore}%
              </div>
            </div>
            <button className="btn-text" onClick={() => setHudOpen((v) => !v)} aria-expanded={hudOpen} aria-label={hudOpen ? 'Hide task list' : 'Show task list'}>
              {hudOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
          </div>
          {hudOpen && (
            <ol className="hud-task-list">
              {l1.perTask.map((t) => {
                const isNow = task?.id === t.id;
                return (
                  <li key={t.id} className={`${t.passed ? 'done' : ''} ${isNow ? 'now' : ''}`}>
                    {t.passed ? <CheckCircle2 size={14} /> : <Circle size={14} />}
                    <span>
                      {t.title}
                      {t.predicatePassed && t.triggerObserved && !t.dependenciesMet && <small>Recorded · waiting for prerequisites</small>}
                      {isNow && <small>{hintFor(cartridge.tasks.find((x) => x.id === t.id)!)}</small>}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        <div className="hud-actions">
          <div className="segmented hud-seg" role="radiogroup" aria-label="Camera view">
            <button role="radio" aria-checked={viewMode === 'first'} className={viewMode === 'first' ? 'active' : ''} onClick={() => setViewMode('first')}>
              <Eye size={13} /> 1st View
            </button>
            <button role="radio" aria-checked={viewMode === 'third'} className={viewMode === 'third' ? 'active' : ''} onClick={() => setViewMode('third')}>
              <UserIcon size={13} /> 3rd View
            </button>
          </div>
          <button className="hud-btn" title="Capture room for review" aria-label="Capture room" disabled={status.state !== 'ready' && status.state !== 'partial'} onClick={() => setCapture(n => n + 1)}><Camera size={16} /></button>
          <button className="hud-btn" onClick={() => setMuted((m) => !m)} aria-pressed={muted} aria-label={muted ? 'Unmute colleagues' : 'Mute colleagues'} title={muted ? 'Unmute' : 'Mute'}>
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <button className="hud-btn" onClick={() => openOs()} disabled={ending || paused} title="Open workstation (F when nearby)">
            <Monitor size={16} /> Workstation
          </button>
          <button className="hud-btn hud-end" onClick={endShift} disabled={ending || paused} id="end-shift">
            <Flag size={16} /> {ending ? 'Scoring…' : 'End Shift'}
          </button>
        </div>
      </div>

      {sessionWarn && !endError && (
        <div className="hud-warning" role="status">
          Could not register this shift with Jira. Leave and reopen the simulation before ending your shift so it can be scored.
        </div>
      )}
      {status.state === 'partial' && status.missing.length > 0 && (
        <div className="hud-warning" role="status">
          Some 3D models could not load ({status.missing.slice(0, 3).join(', ')}). Every task still works.
        </div>
      )}
      {endError && (
        <div className="hud-warning error" role="alert">
          Scoring failed: {endError}
          <button className="btn-text" onClick={() => setEndError(null)}>
            <X size={13} />
          </button>
        </div>
      )}

      {!osOpen && !chatNpc && !ending && (proxNpc || prox.workstation) && (
        <div className="hud-prompt" aria-live="polite">
          {proxNpc && (
            <button onClick={() => talkTo(proxNpc.id)} style={{ borderColor: proxNpc.badgeColor ?? palette.secondary }}>
              <kbd style={{ background: proxNpc.badgeColor ?? palette.secondary, color: contrastText(proxNpc.badgeColor ?? palette.secondary) }}>T</kbd> Talk to {npcName(proxNpc)}
            </button>
          )}
          {prox.workstation && (
            <button onClick={() => openOs()} style={{ borderColor: palette.primary }}>
              <kbd style={{ background: palette.primary, color: contrastText(palette.primary) }}>F</kbd> Use the workstation
            </button>
          )}
        </div>
      )}
      {!osOpen && !chatNpc && !proxNpc && !prox.workstation && !toasts.length && !subtitle && status.state !== 'loading' && <div className="hud-keys">WASD move · Drag look · T talk · F desk</div>}

      {subtitle && subNpc && !chatNpc && (
        <div className="hud-subtitle" aria-live="polite">
          <strong style={{ color: subNpc.badgeColor ?? palette.accent }}>{npcName(subNpc)}:</strong> <Spans spans={subtitle.display} />
        </div>
      )}

      {!osOpen && !chatNpc && !ending && toasts.length > 0 && (
        <div className="stage-toasts">
          {toasts.slice(-1).map((t) => (
            <div key={t.id} className="os-toast alert">
              <BellRing size={14} />
              <div>
                <details><summary>{t.title.split(/\s+/).slice(0, 4).join(' ')}</summary><p>{t.body}</p></details>
                <div className="toast-actions">
                  {cartridge.osProfile.enabledApps.includes('phone') && <button onClick={() => (openOs('phone'), store.dismissToast(t.id))}>Open phone</button>}
                  <button onClick={() => store.dismissToast(t.id)}>Dismiss</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {chatNpc && <ChatPanel key={chatNpc} cartridge={cartridge} store={store} adapter={adapter} npcId={chatNpc} thinking={thinking === chatNpc} speaking={speaking === chatNpc} taskTitle={task?.title} onClose={() => setChatNpc(null)} />}

      {notice && <div className="task-notice" role="status">{notice} · {l1.deterministicScore}%</div>}
      {osMounted && (
        <div className="stage-os-layer" hidden={!osOpen} aria-hidden={!osOpen}>
          <OSDesktopShell store={store} cartridge={cartridge} onClose={() => setOsOpen(false)} talkTo={talkTo} onSlide={onSlide} launch={launch} active={osOpen} />
        </div>
      )}
      {ending && (
        <div className="stage-loading" role="status">
          <div className="os-boot-ring" />
          <p>Scoring your shift…</p>
        </div>
      )}
    </div>
  );
}

function ChatPanel({ cartridge, store, adapter, npcId, thinking, speaking, taskTitle, onClose }: { cartridge: SimulationCartridge; store: SimStore; adapter: InobAdapter; npcId: string; thinking: boolean; speaking: boolean; taskTitle?: string; onClose: () => void }) {
  const npc = cartridge.inobCharacters.find((n) => n.id === npcId)!;
  const dialogue = useSim(store, (s) => s.dialogue);
  const moods = useSim(store, (s) => s.npcMoods);
  const activeTitle = useSim(store, (s) => s.activeTitle);
  const tickets = useSim(store, (s) => s.tickets);
  const presenter = useSim(store, (s) => s.presenter);
  const turns = dialogue.filter((d) => d.npcId === npcId);
  const [text, setText] = useState('');
  const [interim, setInterim] = useState('');
  const [listening, setListening] = useState(false);
  const [micErr, setMicErr] = useState<string | null>(null);
  const [aiErr, setAiErr] = useState<string | null>(null);
  const listener = useRef<Listener | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  // Refs, not state: the mic's onEnd callback outlives renders and must see current values.
  const closed = useRef(false);
  const busy = useRef(false);
  busy.current = thinking;

  useEffect(() => {
    closed.current = false;
    input.current?.focus();
    return () => {
      closed.current = true;
      listener.current?.stop();
    };
  }, []);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [turns.length, thinking]);

  async function send(raw?: string) {
    const msg = (raw ?? text).trim();
    if (!msg || busy.current || closed.current) return;
    busy.current = true;
    setAiErr(null);
    setText('');
    setInterim('');
    adapter.interrupt();
    const sceneFacts = [`Trainee screen: ${activeTitle}`, taskTitle ? `Current task focus: ${taskTitle}` : 'All tasks are complete'].filter(Boolean);
    const progressFacts = [
      tickets.length ? `Board status: ${tickets.map((t) => `${t.key}=${t.status}${t.comments.length ? ` (${t.comments.length} note${t.comments.length > 1 ? 's' : ''})` : ''}`).join(', ')}` : '',
      cartridge.osProfile.presentationDeck.enabled ? `Presentation pitch: ${presenter.completed ? 'completed' : `slide ${presenter.slideIndex + 1}`}` : '',
    ].filter(Boolean);
    try {
      await adapter.talk(npcId, msg, sceneFacts, progressFacts);
    } catch (e) {
      if (!closed.current) {
        setText(msg);
        setAiErr((e as Error)?.message || 'Unable to reach live AI for this colleague.');
      }
    } finally {
      busy.current = false;
    }
  }

  function toggleMic() {
    setMicErr(null);
    if (listening) {
      listener.current?.stop();
      listener.current = null;
      setListening(false);
      return;
    }
    adapter.interrupt();
    let latest = '';
    listener.current = startListening({
      continuous: false,
      onText: (finalText, partial) => {
        latest = finalText;
        setText(finalText);
        setInterim(partial);
      },
      onError: (m) => {
        setMicErr(m);
        setListening(false);
      },
      onEnd: () => {
        if (closed.current) return; // the panel closed while listening: send nothing
        setListening(false);
        setInterim('');
        if (latest.trim()) void send(latest);
      },
    });
    setListening(!!listener.current);
  }

  const mood = moods[npcId] ?? npc.initialMood;
  const npcBadge = npc.badgeColor ?? '#2563EB';
  const badgeFg = contrastText(npcBadge);
  return (
    <aside className="chat-panel" role="dialog" aria-label={`Conversation with ${npcName(npc)}`} style={{ borderTop: `4px solid ${npcBadge}` }}>
      <header className="chat-head">
        <div style={{ minWidth: 0 }}>
          <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <span style={{ width: 10, height: 10, borderRadius: '50%', background: npcBadge, display: 'inline-block', flexShrink: 0 }} />
            {npcName(npc)}
          </strong>
          <div className="chat-role">
            {npc.role} · <span className={`mood-dot mood-${mood}`} /> {mood}
            {speaking && <span className="chat-speaking"> · speaking</span>}
          </div>
        </div>
        <button className="btn-text" onClick={onClose} aria-label="Close conversation">
          <X size={16} />
        </button>
      </header>
      <div className="chat-list" ref={list} aria-live="polite">
        {turns.length === 0 && (
          <p className="chat-empty">
            <MessageSquare size={14} /> Say hello, ask about your task, or report what you finished.
          </p>
        )}
        {turns.map((t, i) => (
          <div key={i} className={`chat-msg ${t.speaker}`} style={t.speaker === 'trainee' ? { background: npcBadge, color: badgeFg } : undefined}>
            {t.speaker === 'npc' ? <Spans spans={toDisplaySpans(t.text)} /> : t.text}
            {t.speaker === 'npc' && t.source === 'trigger' && <span className="chat-src"> <Sparkles size={10} /></span>}
          </div>
        ))}
        {thinking && <div className="chat-msg npc thinking" aria-label="Thinking">…</div>}
      </div>
      {aiErr && (
        <div className="chat-err" role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span>{aiErr}</span>
          {text.trim() && (
            <button type="button" className="btn-outlined" style={{ padding: '3px 8px', fontSize: 12, flexShrink: 0 }} onClick={() => void send()} disabled={thinking}>
              Retry
            </button>
          )}
        </div>
      )}
      {micErr && <p className="chat-err">{micErr}</p>}
      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          ref={input}
          value={text + (interim ? ` ${interim}` : '')}
          onChange={(e) => setText(e.target.value.slice(0, 1200))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={`Message ${npcName(npc)}`}
          rows={2}
          aria-label={`Message ${npcName(npc)}`}
        />
        <div className="chat-buttons">
          <button type="button" className={listening ? 'btn-clay' : 'btn-outlined'} onClick={toggleMic} disabled={!speechRecognitionSupported()} aria-pressed={listening} aria-label={listening ? 'Stop listening' : 'Speak'} title={speechRecognitionSupported() ? 'Speak' : 'Speech input is not available in this browser'}>
            {listening ? <MicOff size={15} /> : <Mic size={15} />}
          </button>
          <button type="submit" className="btn-clay" disabled={!text.trim() || thinking} aria-label="Send">
            <Send size={15} />
          </button>
        </div>
      </form>
    </aside>
  );
}
