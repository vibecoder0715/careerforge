// Deterministic OS event + state-key contract shared by the backend verifier and the browser
// player (static/app-ui imports this file). Mirrors skills/os-desktop-config/references/vfs-events-spec.md.
// Pure TypeScript: no Node, DOM or Forge imports.

import type { StateMap } from './evaluation';

export const OS_EMITTED_EVENTS = [
  'sim:started',
  'vfs:file_saved',
  'mail:sent',
  'mail:replied',
  'mini_jira:status_changed',
  'terminal:cmd_executed',
  'presenter:pitch_completed',
  'inob:dialogue_turn',
  'phone:alert_acked',
] as const;
export type OsEvent = (typeof OS_EMITTED_EVENTS)[number];

/** Structural view of the cartridge fields this module reads (works on unvalidated input too). */
export interface ContractView {
  osProfile?: {
    vfsFiles?: Array<{ path?: unknown; content?: unknown }>;
    seedEmails?: Array<{ id?: unknown }>;
    seedMiniJiraTickets?: Array<{ key?: unknown; status?: unknown }>;
    phoneAlerts?: Array<{ id?: unknown }>;
  };
  inobCharacters?: Array<{ id?: unknown; initialMood?: unknown }>;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const ids = <T>(list: T[] | undefined, pick: (t: T) => unknown): string[] =>
  (Array.isArray(list) ? list : []).map(pick).map(str).filter((s): s is string => !!s);

export function declaredVfsPaths(c: ContractView): string[] {
  return ids(c.osProfile?.vfsFiles, (f) => f?.path);
}
export function declaredEmailIds(c: ContractView): string[] {
  return ids(c.osProfile?.seedEmails, (e) => e?.id);
}
export function declaredTicketKeys(c: ContractView): string[] {
  return ids(c.osProfile?.seedMiniJiraTickets, (t) => t?.key);
}
export function declaredAlertIds(c: ContractView): string[] {
  return ids(c.osProfile?.phoneAlerts, (a) => a?.id);
}
export function declaredNpcIds(c: ContractView): string[] {
  return ids(c.inobCharacters, (n) => n?.id);
}

/**
 * State keys the player holds before the trainee acts, mirroring the SimStore constructor in
 * static/app-ui/src/os/vfsStore.ts. Seed VFS files are included because saving one untouched
 * writes its seed content. mail:replied:*, phone:*.acked and terminal:last_exit_code start unset.
 */
export function initialStateMap(c: ContractView): StateMap {
  const list = <T>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);
  const out: StateMap = {};
  for (const f of list(c.osProfile?.vfsFiles)) {
    const path = str(f?.path);
    if (path && typeof f?.content === 'string') out[`vfs:${path}`] = f.content;
  }
  out['mail:sent_count'] = 0;
  out['presenter:completed'] = false;
  for (const t of list(c.osProfile?.seedMiniJiraTickets)) {
    const key = str(t?.key);
    if (key && typeof t?.status === 'string') out[`mini_jira:${key}.status`] = t.status;
  }
  for (const n of list(c.inobCharacters)) {
    const id = str(n?.id);
    if (id) out[`inob:${id}.turns`] = 0;
    if (id && typeof n?.initialMood === 'string') out[`inob:${id}.mood`] = n.initialMood;
  }
  return out;
}

/** Every event a task may use as triggerEvent: OS events + declared phone alerts + NPC mood shifts. */
export function validTriggerEvents(c: ContractView): string[] {
  return [
    ...OS_EMITTED_EVENTS,
    ...declaredAlertIds(c).map((id) => `phone:alert_shown:${id}`),
    ...declaredNpcIds(c).map((id) => `inob:mood_shift:${id}`),
  ];
}

export function isOsEvent(event: string): event is OsEvent {
  return (OS_EMITTED_EVENTS as readonly string[]).includes(event);
}

export interface StateKeyCheck {
  ok: boolean;
  reason?: string;
  suggestion?: string;
}

/** Validates a completionPredicate.stateKey against the deterministic mutable-key grammar. */
export function isMutableStateKey(key: string, c: ContractView): StateKeyCheck {
  if (key === 'mail:sent_count' || key === 'presenter:completed' || key === 'terminal:last_exit_code') return { ok: true };
  if (key.startsWith('vfs:')) {
    const path = key.slice(4);
    const paths = declaredVfsPaths(c);
    if (paths.includes(path)) return { ok: true };
    return { ok: false, reason: `VFS path '${path}' is not declared in osProfile.vfsFiles`, suggestion: paths.length ? `vfs:${paths[0]}` : 'Declare the file in osProfile.vfsFiles first' };
  }
  if (key.startsWith('mail:replied:')) {
    const id = key.slice('mail:replied:'.length);
    const emails = declaredEmailIds(c);
    if (emails.includes(id)) return { ok: true };
    return { ok: false, reason: `Seed email '${id}' is not declared`, suggestion: emails.length ? `mail:replied:${emails[0]}` : 'mail:sent_count' };
  }
  const jira = /^mini_jira:(.+)\.status$/.exec(key);
  if (jira) {
    const tickets = declaredTicketKeys(c);
    if (tickets.includes(jira[1]!)) return { ok: true };
    return { ok: false, reason: `Mini-Jira ticket '${jira[1]}' is not declared`, suggestion: tickets.length ? `mini_jira:${tickets[0]}.status` : 'Declare the ticket in osProfile.seedMiniJiraTickets' };
  }
  const ack = /^phone:(.+)\.acked$/.exec(key);
  if (ack) {
    const alerts = declaredAlertIds(c);
    if (alerts.includes(ack[1]!)) return { ok: true };
    return { ok: false, reason: `Phone alert '${ack[1]}' is not declared`, suggestion: alerts.length ? `phone:${alerts[0]}.acked` : 'Declare the alert in osProfile.phoneAlerts' };
  }
  const mood = /^inob:(.+)\.(?:mood|turns)$/.exec(key);
  if (mood) {
    const npcs = declaredNpcIds(c);
    if (npcs.includes(mood[1]!)) return { ok: true };
    return { ok: false, reason: `NPC '${mood[1]}' is not declared`, suggestion: npcs.length ? `inob:${npcs[0]}.mood` : 'Declare the NPC in inobCharacters' };
  }
  return {
    ok: false,
    reason: `'${key}' is not a mutable state key`,
    suggestion: 'Use vfs:<declared path>, mail:sent_count, mail:replied:<emailId>, mini_jira:<KEY>.status, presenter:completed, phone:<alertId>.acked, inob:<npcId>.turns, inob:<npcId>.mood or terminal:last_exit_code',
  };
}

/** Which OS event writes a given state key (used for hints and the player's evaluator). */
export function eventForStateKey(key: string): string | null {
  if (key.startsWith('vfs:')) return 'vfs:file_saved';
  if (key === 'mail:sent_count') return 'mail:sent';
  if (key.startsWith('mail:replied:')) return 'mail:replied';
  if (key.startsWith('mini_jira:')) return 'mini_jira:status_changed';
  if (key === 'presenter:completed') return 'presenter:pitch_completed';
  if (key.startsWith('inob:')) return 'inob:dialogue_turn';
  if (key === 'terminal:last_exit_code') return 'terminal:cmd_executed';
  if (/^phone:.+\.acked$/.test(key)) return 'phone:alert_acked';
  return null;
}

export const EMBED_HOST_WHITELIST = ['www.canva.com', 'canva.com', 'docs.google.com', 'view.officeapps.live.com'];

export function isWhitelistedEmbed(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
    return EMBED_HOST_WHITELIST.includes(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Normalizes a whitelisted Canva or Google Slides URL into an embeddable iframe URL. */
export function toEmbedUrl(url: string | undefined): string | null {
  if (!isWhitelistedEmbed(url)) return null;
  try {
    const u = new URL(url!);
    const host = u.hostname.toLowerCase();
    if ((host === 'canva.com' || host === 'www.canva.com') && /\/design\/.+\/(?:view|edit)\/?$/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/\/edit\/?$/i, '/view');
      if (!u.searchParams.has('embed')) u.searchParams.set('embed', '');
      return u.toString().replace(/([?&])embed=(&|$)/, '$1embed$2');
    }
    if (host === 'docs.google.com' && /^\/presentation\/d\/[^/]+\/(?:edit|view|present)\/?$/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/\/(?:edit|view|present)\/?$/i, '/embed');
      return u.toString();
    }
    return u.toString();
  } catch {
    return null;
  }
}

/** INOB actions the bound 3D rigs can perform (Gate 5 + inobAdapter). */
export const INOB_ACTIONS = ['idle', 'talk', 'wave', 'nod', 'cross_arms', 'walk'] as const;
export type InobAction = (typeof INOB_ACTIONS)[number];
export function normalizeInobAction(value: unknown): InobAction | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const aliases: Record<string, InobAction> = { crossarms: 'cross_arms', cross_arm: 'cross_arms', speak: 'talk', gesture: 'talk', gesture_explain: 'talk', stay: 'idle', stand: 'idle' };
  const out = (INOB_ACTIONS as readonly string[]).includes(v) ? (v as InobAction) : aliases[v] ?? null;
  return out;
}
