// Copy-paste texts for Judge Path B (external MCP coding harness). The prompt references tool and
// variable NAMES only; no key, PII map or raw Jira text is ever placed in it.

export const CAREERFORGE_URL = 'https://mcp.atlassian.com/forge/3a01916a-9a4e-4d18-9431-8e5bca70c416';

export function mcpBuildPrompt(opts: { mcpUrl: string; projectKey?: string | null; issueKeys?: string[]; draftId?: string | null; layman?: string }): string {
  const scope = opts.issueKeys?.length ? `issues ${opts.issueKeys.join(', ')}` : opts.projectKey ? `Jira project ${opts.projectKey}` : 'the sample workspace (useDemoWorkspace: true)';
  return [
    `You are building a CareerForge simulation through the CareerForge MCP server at ${opts.mcpUrl}.`,
    `Goal: ${opts.layman?.trim() || 'Build a realistic Day-1 onboarding simulation from our Jira work with a workstation, an interactive supervisor colleague, and an end-of-shift evaluation.'}`,
    '',
    'Use the requested destination. If missing, ask “Web app, localhost or Forge in Jira?” and wait. Never guess.',
    `1. extract-jira-context-brief with deliveryTarget=web|localhost|forge for ${scope}${opts.draftId ? ` (use resumeDraftId=${opts.draftId} to retain my scrubbed SOP and scope)` : ''}. Work ONLY from the aliased Workflow IR it returns. Never ask for or print raw names, emails or keys.`,
    '2. list-tier1-menu and list-secret-var-names. Use secretRef values from the returned varName list only.',
    '3. Check the 4-item sufficiency list: role, OS skin, at least 3 Gherkin tasks, at least 1 colleague. If any item is missing, stop and ask me 2-3 short questions.',
    '4. fetch-tier2-skill-contract with draftId and moduleIds "intake-router,os-<skin>,inob-wiring,realistic-3d,<one occ-* id or custom>". Use the returned Vault traits and draft resources. Use search-resources for missing rules or assets.',
    '5. Use configure-os-profile and wire-inob-characters for full slots if needed. Follow simulation-design-rules.md: give every colleague an 80-2400 char systemPrompt with real traits, plain everyday speech, mood triggers and non-peeking screen rules (no scripted fallbacks). Call finalize-and-verify with draftId, domainPack and patchJson. Preserve template predicates and tailor every ticket, file, reviewer, room, prop (avoiding overlapping monitors), badge, palette, opening app, and rubric to the brief. Merge by id, file path or ticket key. Review seed warnings.',
    '6. If finalize-and-verify returns FAILED, fix every listed path in one pass and call it again. Never weaken a task to make it pass.',
    '7. After PASS, open Studio > Simulations for Forge. For web or localhost, load the exported cartridge in CareerForge static/app-ui, build and test the playable app, and deliver the web build or running local URL. Ask localhost users whether to connect server-side environment keys (`npm run play -- local`) or authenticated Forge OAuth (`npm run play -- forge`) so colleague dialogue and evaluation run on live AI brains. Never request keys in chat, never claim scripted outputs as live AI, capture/review a screenshot for layout polish, and never claim a site is deployed without testing.',
  ].join('\n');
}

export interface AgentConfig { id: string; name: string; logo?: string; where: string; snippet: string }

export function agentConfigs(mcpUrl: string): AgentConfig[] {
  const bridge = JSON.stringify({ mcpServers: { careerforge: { command: 'npx', args: ['-y', 'mcp-remote', mcpUrl] } } }, null, 2);
  return [
    { id: 'json', name: 'MCP JSON', where: 'Merge careerforge into mcpServers in your agent settings.', snippet: bridge },
    { id: 'antigravity', name: 'Antigravity', logo: 'images/integrations/antigravity.png', where: 'Agent panel > MCP Servers > Manage > View raw config (mcp_config.json)', snippet: bridge },
    { id: 'kiro', name: 'Kiro', logo: 'images/integrations/kiro.png', where: '.kiro/settings/mcp.json in your workspace (or ~/.kiro/settings/mcp.json)', snippet: bridge },
    { id: 'claude-code', name: 'Claude Code', logo: 'images/integrations/claude-code.png', where: 'Terminal, then run /mcp in a session to sign in', snippet: `claude mcp add --transport http careerforge ${mcpUrl}` },
    { id: 'cursor', name: 'Cursor', where: '.cursor/mcp.json in your project', snippet: JSON.stringify({ mcpServers: { careerforge: { url: mcpUrl } } }, null, 2) },
  ];
}
