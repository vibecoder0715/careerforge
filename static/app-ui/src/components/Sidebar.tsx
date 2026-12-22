import { useEffect, useState, type ReactNode } from 'react';
import { Home, ShieldCheck, Activity, KeyRound, Box, Info, Sun, Moon, Monitor, ChevronLeft, ChevronRight } from 'lucide-react';
import { BrandLogo } from './BrandLogo';

export type Page = 'intake' | 'privacy' | 'feed' | 'vault' | 'stage' | 'manual';
export type Theme = 'system' | 'bright' | 'dark';
export const PAGES: Page[] = ['intake', 'privacy', 'feed', 'vault', 'stage', 'manual'];

export interface SidebarProps {
  page: Page;
  onNavigate: (p: Page) => void;
  feedBadge: number;
  feedCritical: boolean;
  stageBadge: number;
  vaultBadge: number;
  theme: Theme;
  onTheme: (t: Theme) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

const GUIDE_KEY = 'careerforge_manual_seen';
const safeGet = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const safeSet = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    // storage may be blocked inside the Forge iframe
  }
};

/** Sidebar port: centered wordmark (emblem when collapsed), 27px icons, square badges with brown glow, Manual speech bubble, 3-way theme toggle. */
export function Sidebar({ page, onNavigate, feedBadge, feedCritical, stageBadge, vaultBadge, theme, onTheme, collapsed, onToggleCollapse }: SidebarProps) {
  const [glow, setGlow] = useState(true);
  const [showGuide, setShowGuide] = useState(() => !safeGet(GUIDE_KEY));

  useEffect(() => {
    setGlow(true);
    const t = setTimeout(() => setGlow(false), 4000);
    return () => clearTimeout(t);
  }, [feedBadge, stageBadge, vaultBadge]);

  useEffect(() => {
    const t = setTimeout(() => setShowGuide(false), 3 * 60 * 1000);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (page === 'manual') {
      setShowGuide(false);
      safeSet(GUIDE_KEY, '1');
    }
  }, [page]);

  const items: { id: Page; label: string; icon: ReactNode; badge?: number; critical?: boolean }[] = [
    { id: 'intake', label: 'Intake', icon: <Home size={27} /> },
    { id: 'privacy', label: 'Privacy & Tokens', icon: <ShieldCheck size={27} /> },
    { id: 'feed', label: 'Execution Feed', icon: <Activity size={27} />, badge: feedBadge, critical: feedCritical },
    { id: 'vault', label: 'Catalog & Vault', icon: <KeyRound size={27} />, badge: vaultBadge },
    { id: 'stage', label: 'Simulations', icon: <Box size={27} />, badge: stageBadge },
    { id: 'manual', label: 'Manual', icon: <Info size={27} /> },
  ];

  const themes: { id: Theme; label: string; icon: ReactNode }[] = [
    { id: 'system', label: 'Follows system settings', icon: <Monitor size={24} /> },
    { id: 'bright', label: 'Bright mode', icon: <Sun size={24} /> },
    { id: 'dark', label: 'Dark mode', icon: <Moon size={24} /> },
  ];

  return (
    <aside className={`app-sidebar ${collapsed ? 'collapsed' : 'expanded'}`} id="app-sidebar">
      <div className="sidebar-brand-section">
        <BrandLogo collapsed={collapsed} />
        <button className="sidebar-toggle-btn" id="sidebar-collapse-toggle" onClick={onToggleCollapse} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          {collapsed ? <ChevronRight size={21} /> : <ChevronLeft size={21} />}
        </button>
      </div>

      <nav className="nav-list" aria-label="Main Navigation">
        {items.map((item) => (
          <div key={item.id} style={{ position: 'relative' }}>
            <button id={`nav-${item.id}`} className={`nav-item ${page === item.id ? 'active' : ''}`} onClick={() => onNavigate(item.id)} title={collapsed ? item.label : undefined} aria-current={page === item.id ? 'page' : undefined}>
              <div className="nav-icon-wrapper">{item.icon}</div>
              {!collapsed && <span className="nav-label">{item.label}</span>}
              {!!item.badge && item.badge > 0 && (
                <span className={`nav-badge ${item.critical ? 'critical' : 'warning'} ${glow ? 'glow-google-brown' : ''} ${collapsed ? 'badge-collapsed' : ''}`} aria-label={`${item.badge} new in ${item.label}`}>
                  {item.badge > 99 ? '99' : item.badge}
                </span>
              )}
            </button>
            {/* Only on the centered Intake hero (Noulette shows it over its hero-only Home), so it never covers page content. */}
            {item.id === 'manual' && showGuide && !collapsed && page === 'intake' && (
              <button
                type="button"
                className="manual-guide-petunjuk"
                id="manual-guide-petunjuk"
                onClick={() => {
                  setShowGuide(false);
                  onNavigate('manual');
                }}
              >
                <svg className="petunjuk-speech-tail" viewBox="0 0 18 20" fill="none" aria-hidden="true">
                  <path d="M 17 0 C 10 2 5 6 1 10 C 5 14 10 18 17 20 Z" className="petunjuk-tail-fill" />
                  <path d="M 17 0 C 10 2 5 6 1 10 C 5 14 10 18 17 20" fill="none" className="petunjuk-tail-stroke" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="petunjuk-text">Exploring how to use CareerForge?</span>
              </button>
            )}
          </div>
        ))}
      </nav>

      <div className="sidebar-bottom-area">
        <div className="theme-toggle-group" role="radiogroup" aria-label="Theme mode selection">
          {themes.map((t) => (
            <button key={t.id} type="button" id={`theme-btn-${t.id}`} className={`theme-segment-btn ${theme === t.id ? 'active' : ''}`} onClick={() => onTheme(t.id)} title={t.label} aria-label={t.label} aria-checked={theme === t.id} role="radio">
              {t.icon}
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}

export { safeGet, safeSet };
