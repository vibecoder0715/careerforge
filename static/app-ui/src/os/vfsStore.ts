// Single shared Virtual Filesystem + Event/State Bus for the Real-Feel Web Desktop OS.
// Every mutation writes a timestamped event into sessionEventLog and the exact state keys from
// skills/os-desktop-config/references/vfs-events-spec.md, which Layer 1 of the evaluator reads.
import { useSyncExternalStore } from 'react';
import type { SessionEvent, StateMap, StateValue } from '@shared/evaluation';
import type { Mood, SimulationCartridge } from '../types';

export interface VfsFile { path: string; mimeType: string; content: string; editable: boolean; savedAt?: number; seeded: boolean }
export interface MailMessage { id: string; from: string; to?: string; subject: string; body: string; attachmentPath?: string; unread: boolean; folder: 'inbox' | 'sent'; inReplyTo?: string; ts: number }
export interface Ticket { key: string; summary: string; status: 'To Do' | 'In Progress' | 'In Review' | 'Done'; priority: string; description: string; comments: Array<{ author: string; text: string; ts: number }> }
export interface PhoneAlert { id: string; callerAlias: string; message: string; triggerOnEvent: string; shown: boolean; acked: boolean; shownAt?: number }
export interface Toast { id: string; title: string; body: string; kind: 'alert' | 'info' | 'npc'; ts: number }
export interface DialogueTurn { speaker: 'trainee' | 'npc'; npcId: string; text: string; ts: number; source?: string }

export interface SimState {
  files: Record<string, VfsFile>;
  mail: MailMessage[];
  tickets: Ticket[];
  alerts: PhoneAlert[];
  stateMap: StateMap;
  eventLog: SessionEvent[];
  presenter: { slideIndex: number; transcript: string; startedAt?: number; completed: boolean; cameraOn: boolean; listening: boolean };
  npcMoods: Record<string, Mood>;
  dialogue: DialogueTurn[];
  toasts: Toast[];
  activeTitle: string;
  startedAt: number;
}

type EventListener = (e: SessionEvent) => void;
const MAX_FILE_CHARS = 20_000;
const now = () => Date.now();

export class SimStore {
  private state: SimState;
  private listeners = new Set<() => void>();
  private eventListeners = new Set<EventListener>();
  /** First occurrence of each event name. Never trimmed, unlike eventLog (capped at 800). */
  private firstEvents = new Map<string, SessionEvent>();
  readonly cartridge: SimulationCartridge;
  readonly home: string;

  constructor(cartridge: SimulationCartridge) {
    this.cartridge = cartridge;
    const os = cartridge.osProfile;
    const files: Record<string, VfsFile> = {};
    for (const f of os.vfsFiles) files[f.path] = { path: f.path, mimeType: f.mimeType, content: f.content, editable: f.editable !== false, seeded: true };
    this.home = os.skin === 'ubuntu' ? '/home/trainee' : '/Users/trainee';
    const stateMap: StateMap = { 'mail:sent_count': 0, 'presenter:completed': false };
    for (const t of os.seedMiniJiraTickets) stateMap[`mini_jira:${t.key}.status`] = t.status;
    const npcMoods: Record<string, Mood> = {};
    for (const n of cartridge.inobCharacters) {
      npcMoods[n.id] = n.initialMood;
      stateMap[`inob:${n.id}.mood`] = n.initialMood;
    }
    this.state = {
      files,
      mail: os.seedEmails.map((m, i) => ({ ...m, unread: m.unread !== false, folder: 'inbox', ts: now() - (os.seedEmails.length - i) * 60_000 })),
      tickets: os.seedMiniJiraTickets.map((t) => ({ ...t, comments: [] })),
      alerts: os.phoneAlerts.map((a) => ({ ...a, shown: false, acked: false })),
      stateMap,
      eventLog: [],
      presenter: { slideIndex: 0, transcript: '', completed: false, cameraOn: false, listening: false },
      npcMoods,
      dialogue: [],
      toasts: [],
      activeTitle: 'Desktop',
      startedAt: now(),
    };
  }

  getState = (): SimState => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  onEvent(fn: EventListener): () => void {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }
  private set(patch: Partial<SimState>) {
    this.state = { ...this.state, ...patch };
    for (const l of [...this.listeners]) l();
  }

  /** Emit an OS event: log it, write its state key, fire matching phone alerts, notify listeners. */
  emit(event: string, stateKey?: string, value?: StateValue, detail?: Record<string, unknown>) {
    const logged = typeof value === 'string' && value.length > 300 ? value.slice(0, 300) : value;
    const e: SessionEvent = { ts: now(), event, ...(stateKey ? { stateKey, value: logged ?? null } : {}), ...(detail ? { detail } : {}) };
    const stateMap = stateKey ? { ...this.state.stateMap, [stateKey]: value ?? null } : this.state.stateMap;
    let alerts = this.state.alerts;
    let toasts = this.state.toasts;
    const fired: SessionEvent[] = [];
    if (alerts.some((a) => !a.shown && a.triggerOnEvent === event)) {
      alerts = alerts.map((a) => {
        if (a.shown || a.triggerOnEvent !== event) return a;
        fired.push({ ts: now(), event: `phone:alert_shown:${a.id}` });
        toasts = [...toasts, { id: `toast_${a.id}`, title: a.callerAlias, body: a.message, kind: 'alert', ts: now() }];
        return { ...a, shown: true, shownAt: now() };
      });
    }
    for (const ev of [e, ...fired]) if (!this.firstEvents.has(ev.event)) this.firstEvents.set(ev.event, ev);
    this.set({ stateMap, alerts, toasts, eventLog: [...this.state.eventLog, e, ...fired].slice(-800) });
    for (const ev of [e, ...fired]) for (const l of [...this.eventListeners]) {
      try {
        l(ev);
      } catch {
        // a listener must never break the bus
      }
    }
  }

  start() {
    if (!this.state.eventLog.some((e) => e.event === 'sim:started')) this.emit('sim:started');
  }

  /** First occurrence of every event name, in the order they first happened. */
  firstOccurrences(): SessionEvent[] {
    return [...this.firstEvents.values()];
  }

  // ── VFS ────────────────────────────────────────────────────────────────────────────────────
  readFile(path: string): VfsFile | undefined {
    return this.state.files[path];
  }
  saveFile(path: string, content: string, mimeType?: string): { ok: boolean; error?: string } {
    const existing = this.state.files[path];
    if (existing && !existing.editable) return { ok: false, error: 'This file is read-only. Use Save a copy to keep your version.' };
    if (content.length > MAX_FILE_CHARS) return { ok: false, error: `Files are limited to ${MAX_FILE_CHARS.toLocaleString()} characters. Shorten it and save again.` };
    const file: VfsFile = { path, mimeType: mimeType ?? existing?.mimeType ?? guessMime(path), content, editable: true, savedAt: now(), seeded: existing?.seeded ?? false };
    this.set({ files: { ...this.state.files, [path]: file } });
    this.emit('vfs:file_saved', `vfs:${path}`, file.content, { path, chars: file.content.length });
    return { ok: true };
  }
  renameFile(from: string, to: string): { ok: boolean; error?: string } {
    const f = this.state.files[from];
    if (!f) return { ok: false, error: 'File not found' };
    if (f.seeded) return { ok: false, error: 'Seeded workplace files cannot be renamed.' };
    if (this.state.files[to]) return { ok: false, error: 'A file with that name exists.' };
    const files = { ...this.state.files };
    delete files[from];
    files[to] = { ...f, path: to };
    const stateMap = { ...this.state.stateMap };
    delete stateMap[`vfs:${from}`]; // graded content follows explicit saves only
    this.set({ files, stateMap });
    return { ok: true };
  }
  deleteFile(path: string): { ok: boolean; error?: string } {
    const f = this.state.files[path];
    if (!f) return { ok: false, error: 'File not found' };
    if (f.seeded) return { ok: false, error: 'Seeded workplace files cannot be deleted.' };
    const files = { ...this.state.files };
    delete files[path];
    const stateMap = { ...this.state.stateMap };
    delete stateMap[`vfs:${path}`];
    this.set({ files, stateMap });
    return { ok: true };
  }

  // ── Mail ───────────────────────────────────────────────────────────────────────────────────
  markRead(id: string) {
    this.set({ mail: this.state.mail.map((m) => (m.id === id ? { ...m, unread: false } : m)) });
  }
  sendMail(input: { to: string; subject: string; body: string; inReplyTo?: string }) {
    const msg: MailMessage = { id: `sent_${now().toString(36)}`, from: 'You', to: input.to, subject: input.subject, body: input.body.slice(0, 4000), unread: false, folder: 'sent', inReplyTo: input.inReplyTo, ts: now() };
    this.set({ mail: [msg, ...this.state.mail] });
    const count = Number(this.state.stateMap['mail:sent_count'] ?? 0) + 1;
    this.emit('mail:sent', 'mail:sent_count', count, { to: input.to, chars: input.body.length, body: input.body.slice(0, 1500), subject: input.subject.slice(0, 200) });
    if (input.inReplyTo && this.cartridge.osProfile.seedEmails.some((e) => e.id === input.inReplyTo)) this.emit('mail:replied', `mail:replied:${input.inReplyTo}`, true, { body: input.body.slice(0, 1500) });
  }

  // ── Mini-Jira ──────────────────────────────────────────────────────────────────────────────
  moveTicket(key: string, status: Ticket['status']) {
    const t = this.state.tickets.find((x) => x.key === key);
    if (!t || t.status === status) return;
    this.set({ tickets: this.state.tickets.map((x) => (x.key === key ? { ...x, status } : x)) });
    this.emit('mini_jira:status_changed', `mini_jira:${key}.status`, status, { from: t.status, to: status });
  }
  commentTicket(key: string, text: string) {
    if (!text.trim()) return;
    this.set({ tickets: this.state.tickets.map((x) => (x.key === key ? { ...x, comments: [...x.comments, { author: 'You', text: text.slice(0, 1000), ts: now() }] } : x)) });
  }

  // ── Terminal ───────────────────────────────────────────────────────────────────────────────
  recordCommand(command: string, exitCode: number) {
    this.emit('terminal:cmd_executed', 'terminal:last_exit_code', exitCode, { command: command.slice(0, 200) });
  }

  // ── Presenter ──────────────────────────────────────────────────────────────────────────────
  setPresenter(patch: Partial<SimState['presenter']>) {
    this.set({ presenter: { ...this.state.presenter, ...patch } });
  }
  completePitch(input: { transcript: string; durationSec: number; slidesCovered: number }) {
    if (this.state.presenter.completed || input.transcript.trim().split(/\s+/).length < 3) return;
    this.set({ presenter: { ...this.state.presenter, completed: true, transcript: input.transcript } });
    this.emit('presenter:pitch_completed', 'presenter:completed', true, { transcript: input.transcript.slice(0, 4000), durationSec: input.durationSec, slidesCovered: input.slidesCovered });
  }

  // ── INOB colleagues ────────────────────────────────────────────────────────────────────────
  recordDialogue(npcId: string, userText: string, reply: string, mood: Mood, source?: string) {
    if (!userText.trim() || !reply.trim() || !this.cartridge.inobCharacters.some(n => n.id === npcId)) return;
    const countKey = 'inob:' + npcId + '.turns';
    const prevMood = this.state.npcMoods[npcId];
    const turns: DialogueTurn[] = [
      { speaker: 'trainee', npcId, text: userText, ts: now() },
      { speaker: 'npc', npcId, text: reply, ts: now(), source },
    ];
    this.set({ stateMap: { ...this.state.stateMap, [countKey]: Number(this.state.stateMap[countKey] ?? 0) + 1 }, dialogue: [...this.state.dialogue, ...turns], npcMoods: { ...this.state.npcMoods, [npcId]: mood } });
    this.emit('inob:dialogue_turn', `inob:${npcId}.mood`, mood, { npcId });
    if (prevMood !== mood) this.emit(`inob:mood_shift:${npcId}`, `inob:${npcId}.mood`, mood, { npcId, from: prevMood, to: mood });
  }
  npcSpeaks(npcId: string, text: string, source = 'trigger') {
    this.set({ dialogue: [...this.state.dialogue, { speaker: 'npc' as const, npcId, text, ts: now(), source }] });
  }
  shiftMood(npcId: string, mood: Mood) {
    if (this.state.npcMoods[npcId] === mood) return;
    this.set({ npcMoods: { ...this.state.npcMoods, [npcId]: mood } });
    this.emit(`inob:mood_shift:${npcId}`, `inob:${npcId}.mood`, mood);
  }

  // ── Phone ──────────────────────────────────────────────────────────────────────────────────
  ackAlert(id: string) {
    const a = this.state.alerts.find((x) => x.id === id);
    if (!a || a.acked) return;
    this.set({ alerts: this.state.alerts.map((x) => (x.id === id ? { ...x, acked: true } : x)), toasts: this.state.toasts.filter((t) => t.id !== `toast_${id}`) });
    this.emit('phone:alert_acked', `phone:${id}.acked`, true);
  }
  pushToast(t: Omit<Toast, 'id' | 'ts'>) {
    this.set({ toasts: [...this.state.toasts, { ...t, id: `toast_${now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, ts: now() }].slice(-5) });
  }
  dismissToast(id: string) {
    this.set({ toasts: this.state.toasts.filter((t) => t.id !== id) });
  }
  setActiveTitle(title: string) {
    if (this.state.activeTitle !== title) this.set({ activeTitle: title });
  }
}

export function guessMime(path: string): string {
  if (/\.csv$/i.test(path)) return 'text/csv';
  if (/\.json$/i.test(path)) return 'application/json';
  if (/\.(md|markdown)$/i.test(path)) return 'text/markdown';
  return 'text/plain';
}

export function useSim<T>(store: SimStore, select: (s: SimState) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(store.getState()), () => select(store.getState()));
}
