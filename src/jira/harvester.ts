import api, { route } from '@forge/api';
import type { RawContextInput, RawIssue, RawUser } from '../privacy/piiScrubber';

// Jira REST v3 reader (runs as the invoking user). Output goes straight into the PII scrubber;
// nothing here is ever returned to an LLM or MCP client directly.

const KEY_RE = /^[A-Z][A-Z0-9_]{0,19}$/;
const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;
const FIELDS = ['summary', 'description', 'issuetype', 'status', 'priority', 'parent', 'subtasks', 'issuelinks', 'assignee', 'reporter', 'labels', 'comment'];

export function sanitizeProjectKey(k: unknown): string | null {
  const v = String(k ?? '').trim().toUpperCase();
  return KEY_RE.test(v) ? v : null;
}
export function parseIssueKeys(input: unknown): string[] {
  return String(input ?? '')
    .split(/[\s,;]+/)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => ISSUE_KEY_RE.test(s))
    .slice(0, 25);
}

async function jiraJson<T>(res: { ok: boolean; status: number; json: () => Promise<unknown>; text: () => Promise<string> }): Promise<T> {
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Jira API ${res.status}: ${body.slice(0, 160)}`);
  }
  return (await res.json()) as T;
}

interface JiraUser { displayName?: string; emailAddress?: string; accountId?: string; accountType?: string }
interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary?: string;
    description?: unknown;
    issuetype?: { name?: string };
    status?: { name?: string };
    priority?: { name?: string };
    parent?: { key?: string };
    subtasks?: Array<{ key: string }>;
    issuelinks?: Array<{ type?: { inward?: string; outward?: string; name?: string }; inwardIssue?: { key: string }; outwardIssue?: { key: string } }>;
    assignee?: JiraUser | null;
    reporter?: JiraUser | null;
    labels?: string[];
    comment?: { comments?: Array<{ author?: JiraUser; body?: unknown; created?: string }> };
  };
}

const toUser = (u?: JiraUser | null): RawUser | null => (u ? { displayName: u.displayName, emailAddress: u.emailAddress, accountId: u.accountId, accountType: u.accountType } : null);

export function mapJiraIssue(i: JiraIssue): RawIssue {
  const f = i.fields ?? {};
  const links = (f.issuelinks ?? []).flatMap((l) => {
    const out: RawIssue['links'] = [];
    if (l.inwardIssue?.key) out.push({ type: l.type?.inward ?? l.type?.name ?? 'relates', direction: 'inward', key: l.inwardIssue.key });
    if (l.outwardIssue?.key) out.push({ type: l.type?.outward ?? l.type?.name ?? 'relates', direction: 'outward', key: l.outwardIssue.key });
    return out;
  });
  return {
    id: i.id,
    key: i.key,
    summary: f.summary ?? '',
    description: f.description,
    issueType: f.issuetype?.name,
    status: f.status?.name,
    priority: f.priority?.name,
    parentKey: f.parent?.key,
    subtaskKeys: (f.subtasks ?? []).map((s) => s.key),
    labels: f.labels ?? [],
    assignee: toUser(f.assignee),
    reporter: toUser(f.reporter),
    links,
    comments: (f.comment?.comments ?? []).slice(-15).map((c) => ({ author: toUser(c.author) ?? undefined, body: c.body, created: c.created })),
  };
}

/** Id of the site's "Acceptance Criteria" custom field, if it has one (Gherkin often lives there). */
async function acceptanceCriteriaField(): Promise<string | undefined> {
  try {
    const res = await api.asUser().requestJira(route`/rest/api/3/field`, { headers: { Accept: 'application/json' } });
    if (!res.ok) return undefined;
    const fields = (await res.json()) as Array<{ id?: string; name?: string }>;
    return fields.find((f) => /^acceptance criteria$/i.test(String(f.name ?? '').trim()))?.id;
  } catch {
    return undefined;
  }
}

export async function harvestJira(opts: { projectKey?: string; issueKeys?: string[]; maxIssues?: number }): Promise<RawContextInput> {
  const keys = opts.issueKeys ?? [];
  const projectKey = sanitizeProjectKey(opts.projectKey) ?? (keys[0] ? keys[0].split('-')[0]! : null);
  if (!projectKey) throw new Error('Provide a Jira projectKey or issueKeys, or set useDemoWorkspace=true.');
  // Most recently updated work first: that is the live workflow, not the project's oldest tickets.
  // Issue keys are restricted to the one project the build is tied to, so a build's visibility
  // check (Browse on that project) covers every issue it contains.
  const scopedKeys = [...new Set(keys)].filter((k) => k.split('-')[0] === projectKey);
  const jql = scopedKeys.length ? `project = "${projectKey}" AND key in (${scopedKeys.join(',')}) ORDER BY created ASC` : `project = "${projectKey}" ORDER BY updated DESC`;
  const max = Math.min(50, opts.maxIssues ?? 30);

  const project = await jiraJson<{ key: string; name?: string; lead?: JiraUser }>(await api.asUser().requestJira(route`/rest/api/3/project/${projectKey}`, { headers: { Accept: 'application/json' } }));
  const acField = await acceptanceCriteriaField();
  const raw: JiraIssue[] = [];
  let nextPageToken: string | undefined;
  for (let page = 0; page < 3 && raw.length < max; page++) {
    const search = await jiraJson<{ issues?: JiraIssue[]; nextPageToken?: string; isLast?: boolean }>(
      await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ jql, fields: acField ? [...FIELDS, acField] : FIELDS, maxResults: max - raw.length, ...(nextPageToken ? { nextPageToken } : {}) }),
      }),
    );
    raw.push(...(search.issues ?? []));
    if (search.isLast || !search.nextPageToken) break;
    nextPageToken = search.nextPageToken;
  }
  const issues = raw.map((i) => ({ ...mapJiraIssue(i), ...(acField ? { acceptanceCriteria: (i.fields as Record<string, unknown>)[acField] } : {}) }));
  return {
    source: 'jira',
    projectKey: project.key ?? projectKey,
    projectName: project.name,
    projectLead: toUser(project.lead),
    issues,
    rawPayloadForTelemetry: { project, issues: raw },
  };
}

export async function listProjects(): Promise<Array<{ key: string; name: string }>> {
  const data = await jiraJson<{ values?: Array<{ key: string; name: string }> }>(
    await api.asUser().requestJira(route`/rest/api/3/project/search?maxResults=50&orderBy=name`, { headers: { Accept: 'application/json' } }),
  );
  return (data.values ?? []).map((p) => ({ key: p.key, name: p.name }));
}

export async function listIssues(projectKey: string): Promise<Array<{ key: string; summary: string; type?: string; status?: string }>> {
  const key = sanitizeProjectKey(projectKey);
  if (!key) return [];
  const data = await jiraJson<{ issues?: JiraIssue[] }>(
    await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql: `project = "${key}" ORDER BY created DESC`, fields: ['summary', 'issuetype', 'status'], maxResults: 50 }),
    }),
  );
  // Summaries are shown to the signed-in Jira user only (their own data, in Jira); never sent to an LLM.
  return (data.issues ?? []).map((i) => ({ key: i.key, summary: i.fields.summary ?? '', type: i.fields.issuetype?.name, status: i.fields.status?.name }));
}
