import api from '@forge/api';
import { redactSecrets } from '../shared/secretPatterns';
import type { TeamworkGraphRelation } from '../privacy/piiScrubber';

// Read-only Teamwork Graph enrichment (scope read:graph:issue:jira, always api.asUser()).
// Uses the curated `jiraWorkItemHierarchy` field with full Jira work-item ARIs
// (ari:cloud:jira:<cloudId>:issue/<issueId>). Every result is fed into the PII scrubber before
// any LLM sees it. Sparse or sandbox sites degrade to status 'empty' / 'unavailable'.

export type GraphRequester = (query: string, variables: Record<string, unknown>, operationName?: string) => Promise<{ data?: unknown; errors?: Array<{ message?: string }> }>;

const defaultRequester: GraphRequester = async (query, variables, operationName) => {
  const res = await api.asUser().requestTeamworkGraph(query, variables, operationName);
  const body = (await res.json()) as { data?: unknown; errors?: Array<{ message?: string }> };
  return body ?? {};
};

const fieldSet = (titleField: 'summary' | 'title') => `id key ${titleField} status { name }`;
const hierarchyQuery = (titleField: 'summary' | 'title') => `
query cforge_jiraWorkItemHierarchy($id: ID!, $kinds: [JiraWorkItemHierarchyKind!]) {
  jiraWorkItemHierarchy(id: $id, kinds: $kinds, first: 25) {
    edges {
      node {
        __typename
        ... on JiraWorkItem { ${fieldSet(titleField)} }
      }
    }
  }
}`;

export function workItemAri(cloudId: string, issueId: string): string {
  return `ari:cloud:jira:${cloudId}:issue/${issueId}`;
}

interface HierarchyNode { __typename?: string; id?: string; key?: string; summary?: string; title?: string; status?: { name?: string } }
function nodesOf(data: unknown): HierarchyNode[] {
  const edges = (data as { jiraWorkItemHierarchy?: { edges?: Array<{ node?: HierarchyNode }> } })?.jiraWorkItemHierarchy?.edges ?? [];
  return edges.map((e) => e.node).filter((n): n is HierarchyNode => !!n && (n.__typename === 'JiraWorkItem' || !!n.key));
}

let titleField: 'summary' | 'title' = 'summary';

export interface GraphEnrichment {
  status: 'ok' | 'empty' | 'unavailable' | 'skipped';
  relations: TeamworkGraphRelation[];
  note?: string;
  queries: number;
}

export async function enrichWithTeamworkGraph(
  cloudId: string | undefined,
  issues: Array<{ id?: string; key: string }>,
  requester: GraphRequester = defaultRequester,
): Promise<GraphEnrichment> {
  if (!cloudId) return { status: 'skipped', relations: [], note: 'No cloudId in the invocation context.', queries: 0 };
  const targets = issues.filter((i) => i.id && /^\d+$/.test(String(i.id))).slice(0, 5);
  if (!targets.length) return { status: 'skipped', relations: [], note: 'No numeric Jira issue ids to build work-item ARIs from.', queries: 0 };
  const relations: TeamworkGraphRelation[] = [];
  let failures = 0;
  let queries = 0;
  let firstError: string | undefined;

  const run = async (issue: { id?: string; key: string }, kinds: string[], label: string) => {
    const vars = { id: workItemAri(cloudId, String(issue.id)), kinds };
    for (let attempt = 0; attempt < 2; attempt++) {
      queries++;
      try {
        const { data, errors } = await requester(hierarchyQuery(titleField), vars, 'cforge_jiraWorkItemHierarchy');
        // Partial GraphQL errors with no usable nodes are failures too (e.g. data: { field: null }).
        if (errors?.length && !nodesOf(data).length) {
          const msg = errors.map((e) => e.message ?? '').join('; ');
          // Schema drift between docs ('summary') and curated examples ('title'): retry once.
          if (attempt === 0 && /(Cannot query field|Field) ["'](summary|title)["']/i.test(msg)) {
            titleField = titleField === 'summary' ? 'title' : 'summary';
            continue;
          }
          throw new Error(msg || 'Teamwork Graph returned errors');
        }
        for (const n of nodesOf(data)) {
          relations.push({ fromKey: issue.key, kind: label === 'blocked' ? 'BLOCKED_BY' : 'RELATED', toKey: n.key, toSummary: n.summary ?? n.title ?? '', toStatus: n.status?.name });
        }
        return;
      } catch (e) {
        failures++;
        firstError ??= redactSecrets(String((e as Error)?.message ?? e)).slice(0, 200);
        return;
      }
    }
  };

  let runs = 0;
  for (const issue of targets) {
    runs += 2;
    await run(issue, ['BLOCKED_BY'], 'blocked');
    await run(issue, ['PARENT', 'CHILD', 'BLOCKS', 'LINKED'], 'related');
  }
  const unique = relations.filter((r, i, a) => a.findIndex((x) => x.fromKey === r.fromKey && x.toKey === r.toKey && x.kind === r.kind) === i);
  if (unique.length) return { status: 'ok', relations: unique, queries, note: failures ? `${failures} graph queries failed: ${firstError}` : undefined };
  if (failures && failures >= runs) return { status: 'unavailable', relations: [], note: firstError, queries };
  return { status: 'empty', relations: [], note: 'Teamwork Graph returned no linked work items for these issues.', queries };
}
