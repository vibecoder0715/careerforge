import type { OsAppId, SimulationCartridge } from '../../types';
import type { SimStore } from '../vfsStore';

export interface AppProps {
  store: SimStore;
  cartridge: SimulationCartridge;
  arg?: string;
  /** Changes on every open() so re-opening the same file is noticed even when arg is unchanged. */
  argNonce?: number;
  /** False while the desktop is hidden behind the 3D office (apps must release the mic). */
  active?: boolean;
  open: (app: OsAppId, arg?: string) => void;
  setTitle: (title: string) => void;
  /** Opens the INOB conversation panel with a colleague. */
  talkTo?: (npcId: string) => void;
  /** Mirrors the active presenter slide onto the 3D screen prop. */
  onSlide?: (slide: { heading: string; bullets: string[] } | null, index: number, total: number, title: string) => void;
}

/** Best-effort match from a caller alias like "[PERSON_1] (Sales Director)" to an NPC id. */
export function npcForAlias(c: SimulationCartridge, alias: string): string | undefined {
  const token = /\[[A-Z]+_[A-Z0-9]+\]/.exec(alias)?.[0];
  return c.inobCharacters.find((n) => (token && n.aliasName.includes(token)) || n.aliasName === alias)?.id ?? c.inobCharacters[0]?.id;
}

export const basename = (p: string) => p.split('/').filter(Boolean).pop() ?? p;
export const dirname = (p: string) => {
  const parts = p.split('/').filter(Boolean);
  parts.pop();
  return '/' + parts.join('/');
};
export const timeLabel = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export const appForPath = (path: string): OsAppId => (/\.csv$/i.test(path) ? 'sheet' : 'docs');

/** Collect every typed alias / name a trainee could address (seed senders + NPCs). */
export function contactsOf(c: SimulationCartridge): string[] {
  const out = new Set<string>();
  for (const m of c.osProfile.seedEmails) out.add(m.from);
  for (const n of c.inobCharacters) out.add(n.aliasName);
  return [...out];
}
