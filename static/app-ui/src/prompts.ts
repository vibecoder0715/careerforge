// Copy-paste texts for Judge Path B (external MCP coding harness). The prompt references tool and
// variable NAMES only; no key, PII map or raw Jira text is ever placed in it.

export const PLACEHOLDER_MCP_URL = 'https://mcp.atlassian.com/forge/<app-uuid>';

export function mcpBuildPrompt(opts: { mcpUrl: string; projectKey?: string | null; issueKeys?: string[]; draftId?: string | null; layman?: string }): string {
  const scope = opts.issueKeys?.length ? `issues ${opts.issueKeys.join(', ')}` : opts.projectKey ? `Jira project ${opts.projectKey}` : 'the sample workspace (useDemoWorkspace: true)';
  return [
    `You are building a CareerForge simulation through the CareerForge MCP server at ${opts.mcpUrl}.`,
    `Goal: ${opts.layman?.trim() || 'Build a realistic Day-1 onboarding simulation from our Jira work with a workstation, an interactive supervisor colleague, and an end-of-shift evaluation.'}`,
    '',
    'Use only the CareerForge tools, in this order:',
    `1. extract-jira-context-brief for ${scope}${opts.draftId ? ` (an existing draftId is ${opts.draftId})` : ''}. Work ONLY from the aliased Workflow IR it returns. Never ask for or print raw names, emails or keys.`,
    '2. list-tier1-menu and list-secret-var-names. Use secretRef values from the returned varName list only.',
    '3. Check the 4-item sufficiency list: role, OS skin, at least 3 Gherkin tasks, at least 1 colleague. If any item is missing, stop and ask me 2-3 short questions.',
    '4. fetch-tier2-skill-contract with moduleIds "intake-router,os-<skin>,inob-wiring,realistic-3d,<one occ-* id or custom>". Load no other domain.',
    '5. configure-os-profile (it returns the valid trigger events and state keys), then wire-inob-characters, then finalize-and-verify with the draftId. Send cartridgeJson with world, tasks and evaluatorConfig, or omit it to let the in-Jira compiler fill them; staged slots are merged in.',
    '6. If finalize-and-verify returns FAILED, fix every listed path in one pass and call it again. Never weaken a task to make it pass.',
    '7. When it returns PASS, reply in 4-6 plain sentences: role, OS skin, number of tasks, colleagues, token savings %, and that it is playable under CareerForge Studio > Simulations.',
  ].join('\n');
}

export interface AgentConfig { id: string; name: string; logo?: string; where: string; snippet: string }

export function agentConfigs(mcpUrl: string): AgentConfig[] {
  const bridge = JSON.stringify({ mcpServers: { careerforge: { command: 'npx', args: ['-y', 'mcp-remote', mcpUrl] } } }, null, 2);
  return [
    { id: 'antigravity', name: 'Antigravity', logo: 'images/integrations/antigravity.png', where: 'Agent panel > MCP Servers > Manage > View raw config (mcp_config.json)', snippet: bridge },
    { id: 'kiro', name: 'Kiro', logo: 'images/integrations/kiro.png', where: '.kiro/settings/mcp.json in your workspace (or ~/.kiro/settings/mcp.json)', snippet: bridge },
    { id: 'claude-code', name: 'Claude Code', logo: 'images/integrations/claude-code.png', where: 'Terminal, then run /mcp in a session to sign in', snippet: `claude mcp add --transport http careerforge ${mcpUrl}` },
    { id: 'cursor', name: 'Cursor', where: '.cursor/mcp.json in your project', snippet: JSON.stringify({ mcpServers: { careerforge: { url: mcpUrl } } }, null, 2) },
  ];
}
