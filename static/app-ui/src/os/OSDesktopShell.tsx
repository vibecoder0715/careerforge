import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { Mail, FolderOpen, FileText, Sheet, KanbanSquare, TerminalSquare, Smartphone, Presentation, Minus, Square, Copy, X, Search, LayoutGrid, Wifi, Volume2, BatteryFull, Power, BellRing } from 'lucide-react';
import type { OsAppId, SimulationCartridge } from '../types';
import { useSim, type SimStore } from './vfsStore';
import type { AppProps } from './apps/common';
import { MailApp } from './apps/MailApp';
import { FileExplorer } from './apps/FileExplorer';
import { DocsEditor } from './apps/DocsEditor';
import { SheetApp } from './apps/SheetApp';
import { MiniJiraApp } from './apps/MiniJiraApp';
import { TerminalApp } from './apps/TerminalApp';
import { PhoneAlerts } from './apps/PhoneAlerts';
import { PresenterApp } from './apps/PresenterApp';

interface AppDef { title: string; Icon: ComponentType<{ size?: number }>; w: number; h: number; Comp: ComponentType<AppProps>; color: string }
export const OS_APPS: Record<OsAppId, AppDef> = {
  mail: { title: 'Mail', Icon: Mail, w: 860, h: 520, Comp: MailApp, color: '#2563eb' },
  explorer: { title: 'Files', Icon: FolderOpen, w: 780, h: 480, Comp: FileExplorer, color: '#d97706' },
  docs: { title: 'Docs', Icon: FileText, w: 760, h: 520, Comp: DocsEditor, color: '#4f46e5' },
  sheet: { title: 'Sheets', Icon: Sheet, w: 860, h: 500, Comp: SheetApp, color: '#16a34a' },
  mini_jira: { title: 'Board', Icon: KanbanSquare, w: 940, h: 520, Comp: MiniJiraApp, color: '#0052cc' },
  terminal: { title: 'Terminal', Icon: TerminalSquare, w: 720, h: 440, Comp: TerminalApp, color: '#111827' },
  phone: { title: 'Phone', Icon: Smartphone, w: 380, h: 600, Comp: PhoneAlerts, color: '#059669' },
  presenter: { title: 'Presenter', Icon: Presentation, w: 920, h: 600, Comp: PresenterApp, color: '#dc2626' },
};

interface Win { id: string; app: OsAppId; arg?: string; argNonce: number; title: string; x: number; y: number; w: number; h: number; z: number; min: boolean; max: boolean }

export interface ShellProps {
  store: SimStore;
  cartridge: SimulationCartridge;
  onClose: () => void;
  talkTo: (npcId: string) => void;
  onSlide: AppProps['onSlide'];
  launch?: { app: OsAppId; arg?: string; nonce: number } | null;
  /** False while the desktop is hidden behind the 3D office. */
  active?: boolean;
}

export function OSDesktopShell({ store, cartridge, onClose, talkTo, onSlide, launch, active = true }: ShellProps) {
  const skin = cartridge.osProfile.skin;
  const apps = cartridge.osProfile.enabledApps;
  const toasts = useSim(store, (s) => s.toasts);
  const mail = useSim(store, (s) => s.mail);
  const alerts = useSim(store, (s) => s.alerts);
  const root = useRef<HTMLDivElement>(null);
  const z = useRef(10);
  const [wins, setWins] = useState<Win[]>([]);
  const [launcher, setLauncher] = useState(false);
  const [query, setQuery] = useState('');
  const [booting, setBooting] = useState(true);
  const [clock, setClock] = useState(() => new Date());
  const drag = useRef<{ id: string; mode: 'move' | 'resize'; sx: number; sy: number; ox: number; oy: number; ow: number; oh: number } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setBooting(false), 650);
    const c = setInterval(() => setClock(new Date()), 15000);
    return () => (clearTimeout(t), clearInterval(c));
  }, []);

  const bounds = () => root.current?.getBoundingClientRect() ?? ({ width: window.innerWidth, height: window.innerHeight } as DOMRect);
  const topInset = skin === 'macos' || skin === 'ubuntu' ? 30 : 0;
  const leftInset = skin === 'ubuntu' ? 64 : 0;
  const bottomInset = skin === 'windows' ? 48 : skin === 'macos' ? 78 : 0;

  const focus = useCallback((id: string) => {
    setWins((ws) => {
      const w = ws.find((x) => x.id === id);
      // Already on top: do not keep raising z (it would eventually cover the taskbar and toasts).
      if (!w || (!w.min && ws.every((x) => x.id === id || x.z < w.z))) return ws;
      z.current += 1;
      return ws.map((x) => (x.id === id ? { ...x, z: z.current, min: false } : x));
    });
  }, []);

  const open = useCallback(
    (app: OsAppId, arg?: string) => {
      if (!apps.includes(app)) return;
      setLauncher(false);
      z.current += 1;
      setWins((ws) => {
        const existing = ws.find((w) => w.app === app);
        if (existing) return ws.map((w) => (w.id === existing.id ? { ...w, arg: arg ?? w.arg, argNonce: arg !== undefined ? w.argNonce + 1 : w.argNonce, min: false, z: z.current } : w));
        const b = bounds();
        const def = OS_APPS[app];
        const maxW = Math.max(280, b.width - leftInset - 24);
        const maxH = Math.max(200, b.height - topInset - bottomInset - 24);
        const w = Math.min(def.w, maxW);
        const h = Math.min(def.h, maxH);
        const off = (ws.length % 6) * 26;
        return [...ws, { id: `w_${app}`, app, arg, argNonce: 0, title: def.title, x: leftInset + Math.max(12, Math.min(90 + off, b.width - w - 12)), y: topInset + Math.max(10, Math.min(30 + off, b.height - h - bottomInset - 10)), w, h, z: z.current, min: false, max: false }];
      });
    },
    [apps, leftInset, topInset, bottomInset], // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => {
    if (launch) open(launch.app, launch.arg);
    else if (cartridge.osProfile.initialOpenApp) open(cartridge.osProfile.initialOpenApp);
  }, [launch?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const top = [...wins].filter((w) => !w.min).sort((a, b) => b.z - a.z)[0];
    store.setActiveTitle(top ? top.title : `${skin === 'windows' ? 'Windows' : skin === 'macos' ? 'macOS' : 'Ubuntu'} desktop`);
  }, [wins, skin, store]);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const b = bounds();
      setWins((ws) =>
        ws.map((w) => {
          if (w.id !== d.id) return w;
          if (d.mode === 'move') return { ...w, x: Math.max(-w.w + 120, Math.min(b.width - 120, d.ox + e.clientX - d.sx)), y: Math.max(topInset, Math.min(b.height - 60, d.oy + e.clientY - d.sy)) };
          return { ...w, w: Math.max(340, Math.min(b.width - w.x, d.ow + e.clientX - d.sx)), h: Math.max(240, Math.min(b.height - bottomInset - w.y, d.oh + e.clientY - d.sy)) };
        }),
      );
    };
    const up = () => (drag.current = null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => (window.removeEventListener('pointermove', move), window.removeEventListener('pointerup', up));
  }, [topInset, bottomInset]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep every window reachable when the iframe shrinks or when returning from the 3D stage.
  const clampWindows = useCallback(() => {
    const b = bounds();
    // The hidden desktop (display:none behind the 3D office) measures 0x0: clamping would crush every window.
    if (!b.width || !b.height) return;
    setWins((ws) =>
      ws.map((w) => {
        const width = Math.min(w.w, Math.max(280, b.width - leftInset - 12));
        const height = Math.min(w.h, Math.max(200, b.height - topInset - bottomInset - 12));
        const x = Math.max(leftInset, Math.min(w.x, b.width - 120));
        const y = Math.max(topInset, Math.min(w.y, b.height - bottomInset - 60));
        return x === w.x && y === w.y && width === w.w && height === w.h ? w : { ...w, x, y, w: width, h: height };
      }),
    );
  }, [leftInset, topInset, bottomInset]);

  useEffect(() => {
    window.addEventListener('resize', clampWindows);
    return () => window.removeEventListener('resize', clampWindows);
  }, [clampWindows]);

  useEffect(() => {
    if (active) clampWindows();
  }, [active, clampWindows]);

  const startDrag = (e: React.PointerEvent, w: Win, mode: 'move' | 'resize') => {
    if (w.max) return;
    e.preventDefault();
    focus(w.id);
    drag.current = { id: w.id, mode, sx: e.clientX, sy: e.clientY, ox: w.x, oy: w.y, ow: w.w, oh: w.h };
  };
  const setTitleFor = (id: string) => (title: string) => setWins((ws) => ws.map((w) => (w.id === id && w.title !== title ? { ...w, title } : w)));
  const close = (id: string) => setWins((ws) => ws.filter((w) => w.id !== id));
  const toggleMin = (id: string) => setWins((ws) => ws.map((w) => (w.id === id ? { ...w, min: !w.min } : w)));
  const toggleMax = (id: string) => {
    z.current += 1;
    setWins((ws) => ws.map((w) => (w.id === id ? { ...w, max: !w.max, z: z.current } : w)));
  };
  const unread = mail.filter((m) => m.folder === 'inbox' && m.unread).length;
  const pendingAlerts = alerts.filter((a) => a.shown && !a.acked).length;
  const badge = (app: OsAppId) => (app === 'mail' ? unread : app === 'phone' ? pendingAlerts : 0);
  const time = clock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const activeApp = [...wins].filter((w) => !w.min).sort((a, b) => b.z - a.z)[0];
  const filtered = useMemo(() => apps.filter((a) => OS_APPS[a].title.toLowerCase().includes(query.toLowerCase())), [apps, query]);

  const controls = (w: Win) =>
    skin === 'macos' ? (
      <div className="traffic" onPointerDown={(e) => e.stopPropagation()}>
        <button className="tl close" aria-label={`Close ${w.title}`} onClick={() => close(w.id)} />
        <button className="tl min" aria-label={`Minimize ${w.title}`} onClick={() => toggleMin(w.id)} />
        <button className="tl max" aria-label={`Zoom ${w.title}`} onClick={() => toggleMax(w.id)} />
      </div>
    ) : (
      <div className="win-controls" onPointerDown={(e) => e.stopPropagation()}>
        <button aria-label={`Minimize ${w.title}`} onClick={() => toggleMin(w.id)}>
          <Minus size={13} />
        </button>
        <button aria-label={`Maximize ${w.title}`} onClick={() => toggleMax(w.id)}>
          {w.max ? <Copy size={11} /> : <Square size={11} />}
        </button>
        <button className="close" aria-label={`Close ${w.title}`} onClick={() => close(w.id)}>
          <X size={14} />
        </button>
      </div>
    );

  const dockIcon = (a: OsAppId, size = 22) => {
    const def = OS_APPS[a];
    const isOpen = wins.some((w) => w.app === a);
    return (
      <button key={a} className={`dock-item ${isOpen ? 'open' : ''}`} title={def.title} aria-label={def.title} onClick={() => (isOpen && activeApp?.app === a ? toggleMin(wins.find((w) => w.app === a)!.id) : open(a))}>
        <span className="dock-glyph" style={{ background: def.color }}>
          <def.Icon size={size} />
        </span>
        {badge(a) > 0 && <span className="dock-badge">{badge(a)}</span>}
      </button>
    );
  };

  return (
    <div className={`os-root os-${skin}`} ref={root} onPointerDown={() => launcher && setLauncher(false)}>
      {booting && (
        <div className="os-boot">
          <div className="os-boot-ring" />
          <p>Signing in to {cartridge.osProfile.hostname}…</p>
        </div>
      )}
      {skin === 'macos' && (
        <header className="mac-menubar">
          <span className="mac-logo">◆</span>
          <strong>{activeApp ? OS_APPS[activeApp.app].title : 'Finder'}</strong>
          <span>File</span>
          <span>Edit</span>
          <span>View</span>
          <span>Window</span>
          <span className="spacer" />
          <Wifi size={13} />
          <BatteryFull size={14} />
          <span>{clock.toLocaleDateString([], { weekday: 'short' })} {time}</span>
        </header>
      )}
      {skin === 'ubuntu' && (
        <>
          <header className="ub-topbar" onPointerDown={(e) => e.stopPropagation()}>
            <button className="ub-activities" onClick={() => setLauncher((v) => !v)}>Activities</button>
            <span className="ub-clock">{clock.toLocaleDateString([], { month: 'short', day: 'numeric' })} {time}</span>
            <span className="ub-status">
              <Wifi size={13} /> <Volume2 size={13} /> <BatteryFull size={14} /> <Power size={13} />
            </span>
          </header>
          <nav className="ub-dock" onPointerDown={(e) => e.stopPropagation()}>
            {apps.map((a) => dockIcon(a, 20))}
            <span className="spacer" />
            <button className="dock-item" aria-label="Show applications" onClick={() => setLauncher((v) => !v)}>
              <span className="dock-glyph grid">
                <LayoutGrid size={20} />
              </span>
            </button>
          </nav>
        </>
      )}

      <div className="os-desktop" style={{ top: topInset, left: leftInset, bottom: bottomInset }}>
        {skin !== 'macos' && (
          <div className="desktop-icons">
            {apps.map((a) => {
              const def = OS_APPS[a];
              return (
                <button key={a} className="desktop-icon" onDoubleClick={() => open(a)} onClick={(e) => e.detail === 1 && skin === 'ubuntu' && open(a)}>
                  <span className="dock-glyph" style={{ background: def.color }}>
                    <def.Icon size={24} />
                  </span>
                  <span>{def.title}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {wins.map((w) => {
        const def = OS_APPS[w.app];
        // Minimized windows stay mounted (hidden) so unsaved text, terminal history and the camera survive.
        const style: React.CSSProperties = {
          ...(w.max ? { left: leftInset, top: topInset, width: `calc(100% - ${leftInset}px)`, height: `calc(100% - ${topInset + bottomInset}px)` } : { left: w.x, top: w.y, width: w.w, height: w.h }),
          zIndex: w.z,
          ...(w.min ? { display: 'none' } : {}),
        };
        return (
          <section key={w.id} className={`os-window ${activeApp?.id === w.id ? 'focused' : ''}`} style={style} onPointerDown={() => focus(w.id)} role="dialog" aria-label={w.title} aria-hidden={w.min || undefined}>
            <div className="os-titlebar" onPointerDown={(e) => startDrag(e, w, 'move')} onDoubleClick={() => toggleMax(w.id)}>
              {skin === 'macos' && controls(w)}
              <span className="os-title">
                {skin === 'windows' && <def.Icon size={14} />} {w.title}
              </span>
              {skin !== 'macos' && controls(w)}
            </div>
            <div className="os-window-body">
              <def.Comp store={store} cartridge={cartridge} arg={w.arg} argNonce={w.argNonce} active={active && !w.min} open={open} setTitle={setTitleFor(w.id)} talkTo={talkTo} onSlide={onSlide} />
            </div>
            {!w.max && <div className="os-resize" onPointerDown={(e) => startDrag(e, w, 'resize')} aria-hidden />}
          </section>
        );
      })}

      {launcher && (
        <div className={`os-launcher launcher-${skin}`} onPointerDown={(e) => e.stopPropagation()}>
          <div className="launcher-search">
            <Search size={14} />
            <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search apps" />
          </div>
          <div className="launcher-grid">
            {filtered.map((a) => {
              const def = OS_APPS[a];
              return (
                <button key={a} onClick={() => open(a)}>
                  <span className="dock-glyph" style={{ background: def.color }}>
                    <def.Icon size={22} />
                  </span>
                  <span>{def.title}</span>
                </button>
              );
            })}
          </div>
          <div className="launcher-foot">
            <span>trainee@{cartridge.osProfile.hostname}</span>
            <button className="os-btn" onClick={onClose}>
              <Power size={13} /> Leave workstation
            </button>
          </div>
        </div>
      )}

      {skin === 'windows' && (
        <footer className="win-taskbar" onPointerDown={(e) => e.stopPropagation()}>
          <div className="win-task-center">
            <button className="win-start" aria-label="Start" onClick={() => setLauncher((v) => !v)}>
              <span className="win-logo">
                <i />
                <i />
                <i />
                <i />
              </span>
            </button>
            {apps.map((a) => dockIcon(a, 18))}
          </div>
          <div className="win-tray">
            <Wifi size={13} />
            <Volume2 size={13} />
            <span className="win-clock">
              {time}
              <small>{clock.toLocaleDateString()}</small>
            </span>
          </div>
        </footer>
      )}
      {skin === 'macos' && <nav className="mac-dock">{apps.map((a) => dockIcon(a, 24))}</nav>}

      <div className="os-toasts">
        {toasts.slice(-3).map((t) => (
          <div key={t.id} className={`os-toast ${t.kind}`}>
            <BellRing size={14} />
            <div>
              <strong>{t.title}</strong>
              <p>{t.body}</p>
              <div className="toast-actions">
                {t.kind === 'alert' && apps.includes('phone') && <button onClick={() => (open('phone'), store.dismissToast(t.id))}>Open phone</button>}
                <button onClick={() => store.dismissToast(t.id)}>Dismiss</button>
              </div>
            </div>
          </div>
        ))}
      </div>
      <button className="os-exit" onClick={onClose}>
        <X size={13} /> Back to office
      </button>
    </div>
  );
}
