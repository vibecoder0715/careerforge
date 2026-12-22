import type { RawContextInput, RawIssue } from '../privacy/piiScrubber';

// 1-Click Sample Enterprise Workspace. Realistic multi-issue Jira context (with mock PII such as
// sarah.chen@acmeretail.com, Acme Retail Group, 10.42.8.15, $48,500 and a leaked CRM token) so
// judges on blank Jira sites immediately see typed aliasing and the raw-vs-IR token reduction.
// All people, companies, hosts and tokens below are fictional.

type Adf = { type: string; version?: number; content?: Adf[]; text?: string; attrs?: Record<string, unknown>; marks?: Array<{ type: string; attrs?: Record<string, unknown> }> };
const text = (t: string, marks?: Adf['marks']): Adf => ({ type: 'text', text: t, ...(marks ? { marks } : {}) });
const p = (...parts: Array<string | Adf>): Adf => ({ type: 'paragraph', content: parts.map((x) => (typeof x === 'string' ? text(x) : x)) });
const h = (level: number, t: string): Adf => ({ type: 'heading', attrs: { level }, content: [text(t)] });
const ul = (...items: string[]): Adf => ({ type: 'bulletList', content: items.map((i) => ({ type: 'listItem', content: [p(i)] })) });
const mention = (name: string, id: string): Adf => ({ type: 'mention', attrs: { id, text: `@${name}`, accessLevel: '' } });
const doc = (...content: Adf[]): Adf => ({ type: 'doc', version: 1, content });
const strong = (t: string) => text(t, [{ type: 'strong' }]);

const users = {
  sarah: { displayName: 'Sarah Chen', emailAddress: 'sarah.chen@acmeretail.com', accountId: '712020:5fb4febc-acme-0001' },
  marcus: { displayName: 'Marcus Lee', emailAddress: 'marcus.lee@acmeretail.com', accountId: '712020:5fb4febc-acme-0002' },
  priya: { displayName: 'Priya Nair', emailAddress: 'priya.nair@acmeretail.com', accountId: '712020:5fb4febc-acme-0003' },
  daniel: { displayName: 'Daniel Okafor', emailAddress: 'daniel.okafor@acmeretail.com', accountId: '712020:5fb4febc-acme-0004' },
};

function issue(partial: Omit<RawIssue, 'id'> & { id: string }): RawIssue {
  return partial;
}

export function buildDemoWorkspace(): RawContextInput {
  const issues: RawIssue[] = [
    issue({
      id: '10101',
      key: 'ACME-101',
      summary: 'Day-1 onboarding: Sales intern renewal desk for Northwind Logistics Ltd',
      issueType: 'Epic',
      status: 'In Progress',
      priority: 'High',
      labels: ['role:sales-intern', 'onboarding', 'policy-2026-q4'],
      assignee: users.priya,
      reporter: users.sarah,
      description: doc(
        h(2, 'Goal'),
        p('New sales interns at ', strong('Acme Retail Group'), ' shadow the renewal desk. ', mention('Sarah Chen', users.sarah.accountId), ' (Regional Sales Director) owns the Northwind Logistics Ltd account worth $48,500 ARR.'),
        h(3, 'New discount policy (effective Q4)'),
        ul('Finance caps renewal discounts at 15% without CFO approval.', 'Any request above 15% must be escalated to Marcus Lee (Finance Controller).', 'Contact the customer from the CRM only, never from personal email.'),
        p('CRM host: https://crm.acme.internal/deals/4471 (VPN 10.42.8.15). Questions go to sarah.chen@acmeretail.com or +60 12-345 6789.'),
      ),
      comments: [
        { author: users.sarah, created: '2026-12-14T09:12:00.000Z', body: doc(p('Hi Priya, please pair the intern with Daniel Okafor for the first two calls. Northwind asked for 20% off again.')) },
        { author: users.marcus, created: '2026-12-15T11:40:00.000Z', body: doc(p('Reminder: 15% is the hard ceiling. I will not sign anything above $41,225 net.')) },
      ],
      links: [],
    }),
    issue({
      id: '10102',
      key: 'ACME-102',
      summary: 'Update Q4 pipeline sheet with approved renewal terms',
      issueType: 'Story',
      status: 'To Do',
      priority: 'High',
      parentKey: 'ACME-101',
      labels: ['crm'],
      assignee: users.priya,
      reporter: users.sarah,
      acceptanceCriteria: doc(
        p('Given the Q4_Pipeline.csv lists Northwind Logistics Ltd with DiscountCapPct 15'),
        p('When the intern records the approved discount in Renewal_Terms.md'),
        p('Then the terms show 15% and no higher discount is promised'),
      ),
      description: doc(p('Export from the CRM (', text('https://crm.acme.internal/reports/q4'), ') is attached as Q4_Pipeline.csv. Employee login EMP-48213 has read access.')),
      comments: [
        {
          author: users.daniel,
          created: '2026-12-16T08:05:00.000Z',
          body: doc(p('Temporary CRM export token for the intern laptop: sk-live_4f9a1c7e2b8d6a0f3e5c9b1a7d2e4f60 (rotate after Friday).')),
        },
      ],
      links: [],
    }),
    issue({
      id: '10103',
      key: 'ACME-103',
      summary: 'Reply to Northwind buyer email holding the 15% cap',
      issueType: 'Story',
      status: 'To Do',
      priority: 'High',
      parentKey: 'ACME-101',
      labels: ['email'],
      assignee: users.priya,
      reporter: users.sarah,
      acceptanceCriteria: doc(
        p('Given the Northwind buyer emailed asking for 20% off'),
        p('When the intern replies from the CRM mail client'),
        p('Then the reply offers onboarding support instead of a larger discount'),
      ),
      description: doc(p('Buyer: Helen Brooks (helen.brooks@northwind-logistics.com, Procurement Lead). She mentioned budget approval of USD 50,000 for the year.')),
      comments: [],
      links: [{ type: 'is blocked by', direction: 'inward', key: 'ACME-102' }],
    }),
    issue({
      id: '10104',
      key: 'ACME-104',
      summary: 'Move renewal ticket to In Review for director sign-off',
      issueType: 'Task',
      status: 'To Do',
      priority: 'Medium',
      parentKey: 'ACME-101',
      labels: [],
      assignee: users.priya,
      reporter: users.sarah,
      acceptanceCriteria: doc(p('Given the renewal terms and the buyer reply are complete'), p('When the intern transitions ACME-104 to In Review'), p('Then Sarah Chen receives the renewal for approval')),
      description: doc(p('Director sign-off happens in the Thursday pipeline review.')),
      comments: [{ author: users.sarah, created: '2026-12-17T16:22:00.000Z', body: doc(p('Thanks Priya. I will review it before the board call with Acme Retail Group leadership.')) }],
      links: [{ type: 'is blocked by', direction: 'inward', key: 'ACME-103' }],
    }),
    issue({
      id: '10105',
      key: 'ACME-105',
      summary: 'Deliver 5-minute renewal pitch to Northwind on camera',
      issueType: 'Story',
      status: 'To Do',
      priority: 'High',
      parentKey: 'ACME-101',
      labels: ['pitch', 'canva'],
      assignee: users.priya,
      reporter: users.sarah,
      acceptanceCriteria: doc(
        p('Given the Canva deck Northwind_Renewal_Q4 is loaded on the meeting room display'),
        p('When the intern presents the ROI story with camera and mic'),
        p('Then the pitch is completed and the transcript is graded'),
      ),
      description: doc(p('Use the team Canva deck. Keep it plain: 3.4x productivity gain, 14-day rollout, 15% loyalty incentive.')),
      comments: [],
      links: [{ type: 'is blocked by', direction: 'inward', key: 'ACME-102' }],
    }),
    issue({
      id: '10106',
      key: 'ACME-106',
      summary: 'Log intern reflection after the first renewal call',
      issueType: 'Sub-task',
      status: 'To Do',
      priority: 'Low',
      parentKey: 'ACME-105',
      labels: [],
      assignee: users.priya,
      reporter: users.priya,
      acceptanceCriteria: doc(p('Given the pitch is finished'), p('When the intern saves Reflection.md'), p('Then the mentor can coach the next call')),
      description: doc(p('Ms. Priya Nair reviews reflections every Friday.')),
      comments: [],
      links: [],
    }),
  ];

  return {
    source: 'demo',
    projectKey: 'ACME',
    projectName: 'Acme Retail Sales Onboarding',
    projectLead: users.sarah,
    issues,
    customBlocklist: ['Northwind Logistics Ltd', 'Acme Retail Group'],
    teamworkGraph: {
      status: 'ok',
      note: 'Sample workspace: Teamwork Graph relations are simulated for blank judge sites.',
      relations: [
        { fromKey: 'ACME-103', kind: 'BLOCKED_BY', toKey: 'ACME-102', toSummary: 'Update Q4 pipeline sheet with approved renewal terms', toStatus: 'To Do' },
        { fromKey: 'ACME-105', kind: 'BLOCKED_BY', toKey: 'ACME-102', toSummary: 'Update Q4 pipeline sheet with approved renewal terms', toStatus: 'To Do' },
        { fromKey: 'ACME-104', kind: 'BLOCKED_BY', toKey: 'ACME-103', toSummary: 'Reply to Northwind buyer email holding the 15% cap', toStatus: 'To Do' },
        { fromKey: 'ACME-101', kind: 'RELATED', toKey: 'FIN-88', toSummary: 'Q4 discount policy owned by Marcus Lee', toStatus: 'Done' },
      ],
    },
    rawPayloadForTelemetry: {
      project: { key: 'ACME', name: 'Acme Retail Sales Onboarding', lead: users.sarah, avatarUrls: { '48x48': 'https://acme.atlassian.net/rest/api/3/universal_avatar/view/type/project/avatar/10410' }, projectTypeKey: 'software', simplified: false, style: 'classic', isPrivate: false },
      issues: issues.map((i) => ({
        id: i.id,
        key: i.key,
        self: `https://acme.atlassian.net/rest/api/3/issue/${i.id}`,
        expand: 'renderedFields,names,schema,operations,editmeta,changelog,versionedRepresentations',
        fields: {
          summary: i.summary,
          description: i.description,
          customfield_10040: i.acceptanceCriteria,
          issuetype: { self: 'https://acme.atlassian.net/rest/api/3/issuetype/10001', id: '10001', name: i.issueType, subtask: i.issueType === 'Sub-task', hierarchyLevel: 0 },
          status: { self: 'https://acme.atlassian.net/rest/api/3/status/10000', name: i.status, statusCategory: { id: 2, key: 'new', colorName: 'blue-gray', name: 'To Do' } },
          priority: { self: 'https://acme.atlassian.net/rest/api/3/priority/2', name: i.priority, id: '2' },
          assignee: { ...i.assignee, active: true, timeZone: 'Asia/Kuala_Lumpur', accountType: 'atlassian' },
          reporter: { ...i.reporter, active: true, timeZone: 'Asia/Kuala_Lumpur', accountType: 'atlassian' },
          labels: i.labels,
          parent: i.parentKey ? { key: i.parentKey } : undefined,
          issuelinks: i.links,
          comment: { comments: i.comments, maxResults: 20, total: i.comments?.length ?? 0, startAt: 0 },
          created: '2026-12-12T08:00:00.000+0800',
          updated: '2026-12-18T09:00:00.000+0800',
        },
      })),
    },
  };
}
