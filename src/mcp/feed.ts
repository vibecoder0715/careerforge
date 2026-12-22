import { store } from '../storage/store';
import { redactSecrets } from '../shared/secretPatterns';

// Live execution feed shown in ExecutionFeedView (MCP calls, skills loaded, verifier runs).

export type FeedKind = 'mcp_call' | 'skill_loaded' | 'verifier' | 'system' | 'player';
export interface FeedVisibility {
  /** When true, only the owner or users with Browse Projects on sourceJiraProject may see this item. */
  restricted?: boolean;
  ownerAccountId?: string;
  sourceJiraProject?: string;
}
export interface FeedEvent extends FeedVisibility {
  id: string;
  ts: number;
  kind: FeedKind;
  title: string;
  detail?: string;
  status?: 'ok' | 'warn' | 'error' | 'info';
  tokens?: number;
  draftId?: string;
}

const KEY = 'feed:events';
const MAX = 200;

export async function appendFeed(e: Omit<FeedEvent, 'id' | 'ts'>): Promise<void> {
  try {
    const list = (await store().get<FeedEvent[]>(KEY)) ?? [];
    list.unshift({ ...e, title: redactSecrets(e.title).slice(0, 160), detail: e.detail ? redactSecrets(e.detail).slice(0, 600) : undefined, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ts: Date.now() });
    await store().set(KEY, list.slice(0, MAX));
  } catch {
    // The feed is observability only; never fail a tool call because of it.
  }
}

export async function listFeed(): Promise<FeedEvent[]> {
  return (await store().get<FeedEvent[]>(KEY)) ?? [];
}

/** Strips internal visibility fields before returning events to Custom UI. */
export function publicFeedEvent(e: FeedEvent): Omit<FeedEvent, keyof FeedVisibility> {
  const { restricted: _r, ownerAccountId: _o, sourceJiraProject: _p, ...pub } = e;
  return pub;
}
