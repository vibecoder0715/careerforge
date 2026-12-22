// Who is calling. Forge passes the platform context as the SECOND handler argument:
// actions get context.principal.accountId, Custom UI resolvers get req.context.accountId.
// Action inputs (the first argument) can be shaped by an LLM, so identity is never read from them.
// There is no /myself fallback (it would need the extra read:jira-user scope). Used to tie
// drafts, builds and attempts to an owner.
export const UNKNOWN_ACCOUNT = 'unknown';

/** The caller's accountId from a Forge context object, or undefined. */
export function callerFromContext(context: unknown): string | undefined {
  const c = context as { principal?: { accountId?: unknown }; accountId?: unknown } | null | undefined;
  const id = c?.principal?.accountId ?? c?.accountId;
  return typeof id === 'string' && id.trim() ? id.trim() : undefined;
}

/** The Jira cloudId from a Forge platform context or installContext ARI, or undefined. */
export function cloudIdFromContext(context: unknown): string | undefined {
  const c = context as { cloudId?: unknown; installContext?: unknown; principal?: { cloudId?: unknown } } | null | undefined;
  for (const candidate of [c?.cloudId, c?.principal?.cloudId]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  if (typeof c?.installContext === 'string') {
    const m = /ari:cloud:jira::site\/([A-Za-z0-9-]+)/.exec(c.installContext);
    if (m?.[1]) return m[1];
  }
  return undefined;
}

/** The trusted platform accountId, or UNKNOWN_ACCOUNT (callers fail closed on unknown). */
export async function accountIdFrom(trustedAccountId?: string): Promise<string> {
  return typeof trustedAccountId === 'string' && trustedAccountId.trim() && trustedAccountId !== UNKNOWN_ACCOUNT ? trustedAccountId.trim() : UNKNOWN_ACCOUNT;
}

/** Fail-closed owner check: records without a recorded owner and unknown callers never match. */
export function ownedBy(record: { ownerAccountId?: string } | null | undefined, accountId: string): boolean {
  if (!accountId || accountId === UNKNOWN_ACCOUNT) return false;
  return Boolean(record?.ownerAccountId && record.ownerAccountId === accountId);
}
