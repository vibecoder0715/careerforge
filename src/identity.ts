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

/** The trusted platform accountId, or UNKNOWN_ACCOUNT (callers fail closed on unknown). */
export async function accountIdFrom(trustedAccountId?: string): Promise<string> {
  return typeof trustedAccountId === 'string' && trustedAccountId.trim() && trustedAccountId !== UNKNOWN_ACCOUNT ? trustedAccountId.trim() : UNKNOWN_ACCOUNT;
}

/** Owner check that tolerates records created before owners were stored. An unknown caller owns nothing. */
export function ownedBy(record: { ownerAccountId?: string } | null | undefined, accountId: string): boolean {
  if (!accountId || accountId === UNKNOWN_ACCOUNT) return false;
  return !record?.ownerAccountId || record.ownerAccountId === accountId;
}
