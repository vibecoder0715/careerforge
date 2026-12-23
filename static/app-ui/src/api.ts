import { localBackend } from './localBackend';

// Forge bridge wrapper. Inside Jira every call goes to the main-resolver (keys and PII maps stay
// server-side). Outside Jira (`npm run play -- local` or `forge`, or static preview) localBackend
// connects to the selected live AI backend (zero scripted colleague replies or synthetic grading).
// @forge/bridge is loaded lazily: it throws at import time when no Custom UI bridge exists.

export const inForge = typeof window !== 'undefined' && typeof (window as unknown as { __bridge?: unknown }).__bridge !== 'undefined';

type Bridge = typeof import('@forge/bridge');
let bridge: Promise<Bridge> | null = null;
// A failed chunk load must not be cached forever: reset so the next call retries.
const loadBridge = () =>
  (bridge ??= import('@forge/bridge').catch((e) => {
    bridge = null;
    throw e;
  }));

export async function call<T = any>(name: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (!inForge) {
    const fn = (localBackend as Record<string, (p: Record<string, unknown>) => Promise<unknown>>)[name];
    if (!fn) throw new Error(`"${name}" needs Jira. Open CareerForge Studio inside Jira to use it.`);
    return (await fn(payload)) as T;
  }
  const { invoke } = await loadBridge();
  const res = (await invoke(name, payload)) as { ok: boolean; data?: T; error?: string };
  if (!res?.ok) throw new Error(res?.error ?? `${name} failed`);
  return res.data as T;
}

export async function getContext(): Promise<Record<string, any> | null> {
  if (!inForge) return null;
  try {
    const { view } = await loadBridge();
    return (await view.getContext()) as Record<string, any>;
  } catch {
    return null;
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}
