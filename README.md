# CareerForge
## Forge any career simulations, for businesses.

> Built for **Atlassian Codegeist 2026 (`Apps for Business Teams`)** · Hosted Atlassian Forge Cloud Simulation Builder, Rovo Architect Agent, Hosted Remote MCP Server (`rovo:mcp`), and Teamwork Graph Integration.

---

## 1. What Does CareerForge Do?

CareerForge is a 100% Atlassian Forge Cloud platform and Remote MCP server that **builds** interactive, playable 3D Day-1 workplace simulations directly from a company's Jira workflows—rather than shipping one fixed game. Companies can also simulate **new company policies and updated workflows** safely before rolling them out to staff.

Every build enforces a privacy-first, token-efficient pipeline:

1. **Jira & Teamwork Graph Extraction + Pre-AI PII Aliasing:** CareerForge reads Jira issues, Gherkin acceptance criteria, uploaded SOPs, and read-only Teamwork Graph links (`jiraWorkItemHierarchy`). Before any AI sees a word, a deterministic privacy gate replaces emails, names, clients, IPs, amounts, IDs, phones, and credentials with consistent typed placeholders (`[EMAIL_1]`, `[PERSON_1]`, `[CLIENT_A]`, `[HOST_1]`, `[AMOUNT_1]`, `[SECRET_1]`). The reversible alias map stays in encrypted Forge KVS (`setSecret`) and never crosses MCP.
2. **Guided Clarification:** Using Tier 1 rules, the AI verifies four essentials—role, OS skin, 3+ Gherkin tasks, and 1+ colleague—asking short questions instead of guessing.
3. **2-Tier Progressive Loading (Token Efficiency):** Upfront, the AI reads only core rules and a compact index of 11 deeply built occupation templates (**Tier 1**, ~515 tokens)—never loading all 11 templates at once. It then fetches **only** the single matching template (**Tier 2**) or skips all 11 (`custom`). On our Sample Enterprise Workspace A/B benchmark, Jira context drops **82%** (3,506 → 626 tokens) and total build context drops **59.8%** (21,226 → 8,527 tokens) with **0 raw PII leaks**.
4. **3D + Desktop OS Assembly & 5-Gate Verification:** The AI (or 1-click Studio compiler) assembles a Windows, macOS, or Ubuntu web desktop, wires 3D colleagues via `inob`, and runs `finalize-and-verify` across five gates: Zod schema, asset + hard secret-leak check, Zero-PII rescan, 4-point Task DAG verification, and a 1-shot Brain-to-3D probe.
5. **Packaged Forge Jira App:** Verified simulations run directly inside Jira Custom UI and post a re-scrubbed 2-layer scorecard back to the Jira issue.

```mermaid
flowchart LR
    A["User Prompt + Jira<br/>& Teamwork Graph"] --> B["Auto Pre-AI PII Aliasing<br/>([PERSON_1], [CLIENT_A])"]
    B --> C["AI Clarification<br/>Rules"]
    C --> D["Tier 1 Core Rules +<br/>11-Template Index"]
    D --> E["Selective Tier 2<br/>(1 Domain or Custom)"]
    E --> F["Build Cartridge +<br/>INOB 3D Wiring"]
    F --> G["5-Gate Verifier &<br/>Brain-to-3D Probe"]
    G --> H["Packaged Forge<br/>Jira Web App"]
```

---

## 2. Future Potential — Why It Matters

CareerForge turns real company workflows into web-app simulations for **employee training**, **new policy and workflow rollouts**, **remote internships**, and **interactive skills-based interviews**.

> With only **12%** of employees strongly agreeing their company onboards well (Gallup), **63%** of remote workers feeling undertrained (Paychex, 2023), and **70%** of new hires deciding job fit within their first month (BambooHR, 2023)—often driven by expectation-versus-reality "shift shock" (The Muse)—CareerForge turns real Jira workflows into PII-sanitized 3D Day-1 simulations to unlock the **82% retention** and **70%+ productivity** potential of structured onboarding (Brandon Hall Group).

### Primary Market — Enterprises & Organizations
* **High Cost of Early Attrition (Gallup, 2023–2026):** Replacing an employee costs **0.5× to 2× their annual salary**; realistic Day-1 workflow previews align expectations before day one.
* **Workplace Skills Crisis (LinkedIn Workplace Learning Reports, 2024–2026):** **49% of L&D professionals** report a skills crisis, and career-development leaders are **88% more likely** to adopt project-based and simulation training.
* **Proven Simulation Impact (SHRM):** Virtual job simulations boost **knowledge retention and employee retention by 30%–50%** over passive slides or videos.
* **Remote Internships & Interactive Interviews (PwC precedent):** Enterprises already deploy **4–5.5 hour** virtual client simulations to evaluate candidates and run remote internships at scale—CareerForge automates building them directly from live Jira boards.

### Sub-Main Potential — Universities & Secondary Schools (Tackling Job Mismatch)
* **Universities:** Partner with employers to run anonymized Jira workflow labs across all 11+ career tracks so graduates enter with hands-on operational practice.
* **Secondary Schools:** Let students experience realistic clinical, engineering, lab, IT, finance, management, and frontline service shifts *before* picking a university major—addressing **job mismatch** early:
  * **Persistent Underemployment (Burning Glass Institute & Strada, *Talent Disrupted*, 2024–2025):** **52%** of recent college graduates are underemployed 1 year out, **45%** remain underemployed **10 years later**, and **73%** who start underemployed stay mismatched a decade on.
  * **Tight Entry-Level Market (NACE Job Outlook, Class of 2026):** Projected entry-level hiring growth is near-flat (**+1.6%**), favoring candidates who already demonstrate day-one workflow readiness.
  * **Global Field-of-Study Mismatch (OECD *Employment Outlook*, 2025–2026):** Highlights lasting wage penalties and gaps between student career expectations and actual job workflows.

---

## 3. Tech Stack

* **Atlassian Forge Cloud (`nodejs22.x`):** Serverless hosting (`jira:projectPage`, `jira:issuePanel`) and encrypted Key-Value Storage (`kvs.setSecret`) running natively inside Jira with zero external servers.
* **Atlassian Rovo & Hosted MCP (`rovo:mcp`, `rovo:agent`, `rovo:skill`):** OAuth 2.1 remote MCP server exposing 10 build tools to external agents (Antigravity, Claude Code, Cursor, Kiro), plus an in-Jira Rovo Architect agent and 6 progressive `SKILL.md` skills.
* **Atlassian Teamwork Graph (`jiraWorkItemHierarchy`):** Read-only GraphQL lookup enriching Jira blocked-by and linked work items before PII scrubbing.
* **React, TypeScript & Vite (Noulette-Inspired Monochrome UI):** High-contrast Black & White Studio interface with self-hosted **Source Serif 4**, **Inter**, and **JetBrains Mono** fonts.
* **Three.js & Meshopt-Compressed `.glb` Assets:** 15 workplace/clinical/lab rooms, 6 rigged characters, and live screen textures bundled inside one `<100 MB` Forge static resource.
* **`inob` Character Wiring:** Connects AI personas, `<think>`-safe action/mood tags, speech queues, and deterministic scripted fallbacks to 3D colleagues.
* **Real-Feel Web Desktop OS:** Windows, macOS, and Ubuntu skins sharing one Virtual Filesystem (`VFS`) across Mail, Files, Docs, Sheets, Mini-Jira, Terminal, Phone Alerts, and a Canva / Google Slides / PowerPoint Camera & Mic Presenter.
* **Deterministic PII Scrubber & 5-Gate Verifier:** Pre-AI typed aliasing, Zod validation, Kahn topological DAG checks, Zero-PII rescan, and hard secret rejection.
* **Optional Named-Secret Vault (AI sees variable names only, never raw keys):**
  * **AI LLM APIs (`KEY_1` / `KEY_2` / `KEY_NPC_FAST` / `KEY_EVALUATOR` — Gemini or OpenAI + automatic failover):** Live colleague dialogue and Layer-2 rubric grading; degrades to scripted fallback if unset.
  * **ElevenLabs API (`KEY_TTS_VOICE` + fallbacks):** Optional realistic character voices; falls back to Browser Web Speech + captions.
  * **Tripo3D v3 / Meshy API (`KEY_3D_TRIPO` / `KEY_3D_MESHY`):** Optional on-demand realistic `.glb` asset generation beyond the bundled catalog.

---

## 4. Setting Up in Jira

### Option A — 1-Click Install (Judges & Jira Admins)
1. Open the **CareerForge Forge Installation Link** provided in the submission and select your Jira Cloud site.
2. Open any Jira project and click **CareerForge Studio** in the left sidebar.
3. Click **Load Sample Enterprise Workspace** to inspect pre-AI PII aliasing, token savings, and build or play a 3D + Desktop OS simulation immediately (or select your own Jira project and issues).

### Option B — Optional API Keys & External Coding Agent (MCP)
1. In **CareerForge Studio → Catalog & Vault**, Jira admins can optionally store named API keys (Gemini, OpenAI, ElevenLabs, Tripo3D, or Meshy) in encrypted Forge storage. Keys are never shown back or exposed to AI agents.
2. To build simulations with an external coding agent (Antigravity, Claude Code, Cursor, or Kiro):
   * In **Atlassian Administration → Apps → Sites → Connected apps → CareerForge**, enable CareerForge's MCP tools for external clients.
   * Copy the agent configuration snippet and build prompt from **Catalog & Vault**, attach `skills/intake-router/SKILL.md`, and sign in with your Atlassian account when prompted.

### Option C — Build & Deploy From Source
1. Install **Git** and **Node.js** (`^22.23.4` or `^24.22.1`, required by `@forge/cli@16.2.0`).
2. Create an Atlassian API token at [id.atlassian.com/manage-profile/security/api-tokens](https://id.atlassian.com/manage-profile/security/api-tokens), then log in and provision a free 90-day developer site:
   ```powershell
   npm install
   npx forge login
   npx forge site provision
   ```
3. Build, optionally set encrypted Gemini keys (`KEY_1` and `KEY_2`), deploy, and install on your demo site:
   ```powershell
   npm run build
   npx forge variables set --encrypt KEY_1 -e production
   npx forge variables set --encrypt KEY_2 -e production
   npx forge deploy -e production
   npx forge install --demo-site -e production
   ```
   *(If you keep local dev keys in an untracked `keypool.env` file, you can also run `.\scripts\set-forge-variables.ps1 -Environment production` to upload encrypted variables without echoing them to the terminal.)*
