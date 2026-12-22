# A/B benchmark (Phase 7)

Measured 2026-12-22 by `npm run benchmark` on the Sample Enterprise Workspace (6 Jira issues). Token counts use the same estimate everywhere (characters / 4). Run A is what a coding agent reads without CareerForge: the raw Jira payload, plus the same skills pack loaded upfront instead of progressively. Run B is the CareerForge MCP path. No LLM was called.

| Measure | Run A: agent only | Run B: agent + CareerForge MCP |
| --- | --- | --- |
| Jira context the agent reads | 3,506 tokens (raw JSON + ADF + comments) | 626 tokens (aliased Workflow IR, 82% smaller) |
| Sensitive values in the AI context | 21 raw entities, 1 raw secret | 0 raw entities (0 rescan hits), 0 raw secrets; 21 typed aliases |
| Occupation templates read | all 11 loaded upfront: 17,720 tokens | 1 (occ-02-biz-sales-hr) inside Tier 2; 10 skipped at 0 tokens |
| Build contracts | none (agent guesses the schema) | Tier 1 515 + Tier 2 7,386 tokens (custom path: 7,312) |
| Total build context | 21,226 tokens | 8,527 tokens (59.8% less) |
| Verification before play | none | 5/5 gates PASS |
| Brain-to-3D probe | n/a | scripted_fallback_verified |
| Playable output | none (code to wire by hand) | 12.3 KB cartridge: 7 Gherkin tasks, 1 colleague, windows OS, pitch on |

## Re-run after deploy with a real agent

Controlled prompt for both runs: "Build a realistic Day-1 onboarding simulation from our Jira project (ACME-ONBOARD) with a Windows workstation, live pitch presentation, an interactive supervisor colleague, and an end-of-shift evaluation."

1. Run A: give the prompt to the coding agent with no CareerForge server or skills. Record the Jira text it pulls, any real names, emails or keys it sees, and what it cannot wire (task graph, OS events, evaluator).
2. Run B: connect the same agent to `https://mcp.atlassian.com/forge/<app-uuid>` with `skills/intake-router/SKILL.md` and send the same prompt. Execution Feed shows each call: `extract-jira-context-brief`, `list-tier1-menu`, `fetch-tier2-skill-contract` (one template or `custom`), `finalize-and-verify` with 5/5 gates.
3. Refresh Simulations in Jira, play the new cartridge, end the shift and post the scorecard to the issue.
