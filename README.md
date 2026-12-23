# CareerForge

> For MCP builds, use the requested destination. If missing, ask **“Web app, localhost or Forge inside Jira?”** and wait. Pass `deliveryTarget` to extraction. Load one pack or custom, enhance it with `patchJson`, verify every issue, file and stakeholder, then test and deliver the requested player. Studio builds directly for Forge. See [Agent Workflow & Local Player](#agent-workflow--local-player).


### Turn Jira work into playable training in Forge, on localhost or on the web.

> Built for **Atlassian Codegeist 2026 (`Apps for Business Teams`)** · Hosted Atlassian Forge Cloud Simulation Builder, Rovo Architect Agent, Hosted Remote MCP Server (`rovo:mcp`), and Teamwork Graph Integration.

<p align="center">
  <img src="docs/screenshots/01-intake-light.jpg" alt="CareerForge Studio Intake" width="49%" />
  <img src="docs/screenshots/10-stage-3rd-person-sales.jpg" alt="CareerForge 3D Workplace Stage" width="49%" />
</p>

---

## 1. Inspiration — Why We Built CareerForge

During a hackathon, speaking with friends working full-time—including a Human Resources (HR) practitioner in Malaysia—highlighted a painful gap in hiring and onboarding: HR teams keep struggling to find job-ready interns and junior hires, and desperately want candidates to practice **real daily company workflows** *before* Day 1—without exposing private customer data, internal links, or secret keys—and have an automatic judge verify their performance.

The numbers behind **job mismatch** make the urgency clear:
* **In Malaysia** (Department of Statistics Malaysia & Khazanah Research Institute): even while graduate unemployment sits around **3.0%–3.2%**, skill-related underemployment remains around **32%–35%+**. Roughly **1 in 3** employed graduates work in roles below their qualifications, while nearly **70%** of Malaysian employers struggle to fill critical roles due to skills mismatch.
* **Worldwide**: only **12%** of employees strongly agree their company does a great job onboarding (Gallup), **63%** of remote workers feel undertrained (Paychex, 2023), and **70%** of new hires decide job fit within their first month (BambooHR, 2023). Replacing a bad hire costs **0.5× to 2×** their yearly salary (Gallup).
* **Simulations Work**: virtual job simulations boost knowledge and employee retention by **30%–50%** (SHRM), and structured onboarding improves retention by up to **82%** and productivity by **70%+** (Brandon Hall Group).

Most companies already track their real workflows, Standard Operating Procedures (SOPs), and incidents inside **Jira**. What was missing was a safe, repeatable way to **turn real Jira boards into playable Day-1 training simulations**—not another hardcoded demo.

---

## 2. What Does CareerForge Do?

CareerForge is a 100% Atlassian Forge Cloud **simulation builder** and Remote MCP server that **compiles** a company's real Jira workflows into interactive, playable 3D Day-1 workplace and desktop OS simulations. Companies can train new hires, evaluate candidates, and test **new policies and updated workflows** safely before rolling them out.

Every build enforces a privacy-first, token-efficient pipeline:

1. **Jira & Teamwork Graph Extraction + Pre-AI PII Aliasing:** CareerForge reads Jira issues, Gherkin acceptance criteria, uploaded SOPs, and read-only Teamwork Graph links (`jiraWorkItemHierarchy`). Before any AI sees a word, a deterministic privacy gate replaces emails, names, clients, IPs, amounts, IDs, phones, and credentials with consistent typed placeholders (`[EMAIL_1]`, `[PERSON_1]`, `[CLIENT_A]`, `[HOST_1]`, `[AMOUNT_1]`, `[SECRET_1]`). The reversible alias map stays in encrypted Forge KVS (`setSecret`) and never crosses MCP.
2. **Guided Clarification:** Using Tier 1 rules, the builder verifies four essentials—role, OS skin, 3+ Gherkin tasks, and 1+ colleague—asking short questions instead of guessing.
3. **2-Tier Progressive Loading (Token Efficiency):** Upfront, the AI reads only core rules and a compact index of domain recipes (**Tier 1**, ~515 tokens)—never loading all domain packs at once. It then fetches **only** the single matching domain contract (**Tier 2**) or skips templates (`custom`). On our A/B benchmark, Jira context drops **82%** (`3,506 → 626` tokens) and total build context drops **59.8%** (`21,226 → 8,527` tokens) with **0 raw PII leaks**.
4. **3D + Desktop OS Assembly & 5-Gate Verification:** Either the built-in In-Jira Compiler or an external coding agent via Atlassian MCP (`https://mcp.atlassian.com/forge/3a01916a-9a4e-4d18-9431-8e5bca70c416`) assembles a Windows, macOS, or Ubuntu web desktop, wires 3D colleagues via `inob`, and passes `finalize-and-verify` across five gates: Zod schema, asset + color + secret-ref checks, Zero-PII rescan, 4-point Task DAG verification, and a 1-shot Brain-to-3D probe.
5. **Packaged Forge Jira App:** Verified simulations run directly inside Jira Custom UI (`jira:projectPage` and `jira:issuePanel`) and post a re-scrubbed 2-layer **Skill Mastery Scorecard** back to the Jira issue.

```mermaid
flowchart LR
    A["Jira Issues + SOPs<br/>& Teamwork Graph"] --> B["Pre-AI PII Scrubber<br/>([PERSON_1], [CLIENT_A])"]
    B --> C["Clarification<br/>Checklist"]
    C --> D["Tier 1 Core Menu<br/>(~515 Tokens)"]
    D --> E["Selective Tier 2<br/>(1 Domain or Custom)"]
    E --> F["Assemble 3D Room,<br/>Desktop OS & INOB NPCs"]
    F --> G["5-Gate Verifier &<br/>Brain-to-3D Probe"]
    G --> H["Playable 3D Shift &<br/>Jira Scorecard"]
```

---

## 3. Product Walkthrough & Screenshots

### CareerForge Studio Inside Jira

| Studio View | Description |
| --- | --- |
| ![Intake Light](docs/screenshots/01-intake-light.jpg) | **Intake Studio (Light Mode):** Pick Jira projects & issues, upload SOPs (`.md`/`.txt`), attach Canva/Google Slides links, scrub PII, or copy the MCP build prompt. |
| ![Intake Dark](docs/screenshots/02-intake-dark.jpg) | **Intake Studio (Dark Mode & Collapsed Sidebar):** High-contrast adaptive dark theme supporting `System`, `Light`, and `Dark` modes inside Jira. |
| ![Privacy and Tokens](docs/screenshots/03-privacy-tokens.png) | **Privacy & Tokens:** Side-by-side Raw vs. Aliased diff view and live token savings meter proving zero raw PII or secrets ever reach external AI models. |
| ![Execution Feed](docs/screenshots/04-execution-feed.png) | **Execution Feed:** Live 3-second polling feed tracking every MCP call, loaded skill, error, and the **5-Gate Verification** checklist. |
| ![Catalog and Vault](docs/screenshots/05-catalog-vault.png) | **Catalog & Vault:** Zero-exposure BYOK encrypted secret vault (AI sees variable names & traits only), copy-paste MCP client snippets, and 3D room/character/prop/OS catalogs. |
| ![Simulations Launcher](docs/screenshots/06-simulations-launcher.png) | **Simulations Launcher:** Launch simulations built directly from your Jira work or issue panel, each styled with a distinct color palette and domain badge. |
| ![Manual Home](docs/screenshots/07-manual-home.jpg) | **Manual Home:** Interactive documentation entry screen with full Walkthrough and guided pointer Tour triggers. |
| ![Manual Walkthrough](docs/screenshots/08-manual-walkthrough.jpg) | **Interactive Walkthrough:** Step-by-step architecture, privacy rules, two-path build flow, and 2-layer evaluation guide. |
| ![Guided Tour](docs/screenshots/09-guided-tour.jpg) | **Interactive Guided Tour:** Keyboard-accessible spotlight tour walking first-time admins across every Studio control. |

### Interactive 3D Workplace & Animated Colleagues

| Stage View | Description |
| --- | --- |
| ![3D Stage 3rd Person](docs/screenshots/10-stage-3rd-person-sales.jpg) | **3rd-Person 3D Office Stage:** Explore the workplace with `WASD`, track live Gherkin task progress in the HUD, receive real-time phone notifications, and view distinct NPC role badges. |
| ![3D Stage 1st Person](docs/screenshots/11-stage-1st-person-desk.jpg) | **1st-Person Workstation View:** Press `V` to switch camera perspectives, `T` to talk to nearby AI colleagues (with voice synthesis & subtitles), and `F` to open the computer workstation. |
| ![3D Stage Product Analyst](docs/screenshots/12-stage-product-analyst.jpg) | **Custom Multi-Domain Stage:** Role-specific 3D room geometry, live wall screen projections, and domain color palettes tailored automatically per simulation. |

### Simulated Desktop OS & Server-Verified Scorecard

| Desktop & Grading | Description |
| --- | --- |
| ![Desktop OS Shell](docs/screenshots/13-desktop-os.jpg) | **Simulated Desktop OS:** Full virtual computer inside the 3D office (macOS, Windows, or Ubuntu skins) featuring Mail, File Explorer, Docs, Sheets, Mini-Jira, Terminal, Phone Alerts, and Slide Presenter. |
| ![Desktop Mail App](docs/screenshots/14-desktop-mail.jpg) | **In-Sim Mail & Shared VFS:** Trainees read scrubbed client emails, reply from CRM mail, edit CSV/Markdown artifacts in Docs/Sheets, triage tickets in Mini-Jira, and present live on camera/mic. |
| ![Skill Mastery Scorecard](docs/screenshots/15-scorecard.jpg) | **2-Layer Server-Verified Scorecard:** Single-use server play sessions verify Layer-1 deterministic OS checks (`vfs:file_saved`, `mail:replied`, `mini_jira:status_changed`, `presenter:pitch_completed`) and Layer-2 AI rubric competencies, then post a re-scrubbed ADF comment to Jira. |

---

## 4. Future Potential — Why It Matters

CareerForge turns real company workflows into web-app simulations for **employee training**, **new policy and workflow rollouts**, **remote internships**, and **interactive skills-based interviews**.

### Primary Market — Businesses & Organizations
* **High Cost of Early Attrition (Gallup, 2023–2026):** Replacing an employee costs **0.5× to 2× their annual salary**; realistic Day-1 workflow previews align expectations and filter candidates before hiring.
* **Workplace Skills Crisis (LinkedIn Workplace Learning Reports, 2024–2026):** **49% of L&D professionals** report a skills crisis, and career-development leaders are **88% more likely** to adopt simulation-based training.
* **Proven Simulation Impact (SHRM):** Virtual job simulations boost **knowledge retention and employee retention by 30%–50%** over passive slides or videos.
* **Zero-Leak Onboarding:** Companies safely simulate real customer tickets, CRM sheets, and internal policies without handing live production access or private data to candidates or AI agents.

### Sub-Main Potential — Universities & Secondary Schools (Tackling Job Mismatch)
* **Universities:** Partner with employers to run anonymized Jira workflow labs across career tracks so graduates enter the workforce with hands-on Day-1 practice.
* **Secondary Schools:** Let students experience realistic engineering, clinical, IT, finance, sales, management, and frontline shifts *before* picking a university major—tackling **job mismatch** early:
  * **Persistent Underemployment (Burning Glass Institute & Strada, *Talent Disrupted*, 2024–2025):** **52%** of recent college graduates are underemployed 1 year out, **45%** remain underemployed **10 years later**, and **73%** who start underemployed stay mismatched a decade on.
  * **Tight Entry-Level Market (NACE Job Outlook, Class of 2026):** Projected entry-level hiring growth is **+1.6%**, rewarding candidates who prove real workflow readiness.

---

## 5. Tech Stack & Architecture

* **Atlassian Forge Cloud (`nodejs22.x`):** Serverless backend (15 functions covering `jira:projectPage`, `jira:issuePanel`, and `rovo:mcp` actions) + encrypted Key-Value Storage (`kvs.setSecret`) running natively inside Jira with zero external servers.
* **Atlassian Hosted Remote MCP (`rovo:mcp`):** OAuth 2.1 remote MCP server at `https://mcp.atlassian.com/forge/3a01916a-9a4e-4d18-9431-8e5bca70c416` exposing **14 typed tools** to external coding agents (Antigravity, Kiro, Claude Code, Cursor).
* **Atlassian Rovo (`rovo:agent`, `rovo:skill`):** Built-in **CareerForge Sim Architect** agent + 4 Rovo skills (`skill-intake-router`, `skill-os-desktop`, `skill-inob-wiring`, `skill-realistic-3d`) for native simulation generation inside Jira.
* **Atlassian Teamwork Graph (`read:graph:issue:jira`):** Read-only GraphQL lookup (`jiraWorkItemHierarchy`) enriching Jira blocked-by and linked work items before PII scrubbing.
* **React, TypeScript & Vite:** High-contrast Studio UI with self-hosted **Source Serif 4**, **Inter**, and **JetBrains Mono** fonts (`OFL-1.1`), strictly compliant with Atlassian CSP.
* **Three.js & Meshopt-Compressed `.glb` Assets:** 15 architectural workplace/clinical/lab/factory rooms with PBR wall/floor/linen finishes, 18 bespoke custom equipment props under `models/custom/`, 14 character archetypes, and live screen textures bundled inside one `<100 MB` Forge static resource.
* **`inob` Character Wiring (Live AI Only):** Connects authentic AI personas (`80–2400` char `systemPrompt`, plain everyday spoken English rules, screen-privacy boundaries, `<think>`-safe action/mood tags, speech queues) directly to 3D colleagues with zero scripted fallback dialogue.
* **Real-Feel Web Desktop OS:** Windows, macOS, and Ubuntu skins sharing one Virtual Filesystem (`VFS`) across Mail, Files, Docs, Sheets, Mini-Jira, Terminal, Phone Alerts, and a Canva / Google Slides / PowerPoint Camera & Mic Presenter.
* **Deterministic PII Scrubber, 5-Gate Verifier & Progress-Grepping Evaluator:** Pre-AI typed aliasing, Zod validation, Kahn topological DAG checks, Zero-PII rescan, color-contrast enforcement, hard secret rejection, and `grepProgressContext` feeding VFS seed-vs-edit diffs, sent mail, Jira transitions + comments, terminal commands, phone acks, and per-NPC transcripts into live AI evaluation (`0/100` `zero_activity` gate when idle).
* **Named-Secret Vault (AI sees variable names only, never raw keys):**
  * **AI LLMs (`KEY_1` / `KEY_2` / `KEY_NPC_FAST` / `KEY_EVALUATOR` — Gemini or OpenAI + automatic failover):** Power genuine live colleague dialogue and Layer-2 progress-grepping rubric grading (surfaces actionable configuration/retry prompts when unset or unavailable rather than scripted/synthetic results).
  * **ElevenLabs (`KEY_TTS_VOICE`):** Optional realistic character voices; falls back cleanly to Browser Web Speech + subtitles.
  * **Tripo3D v3 / Meshy (`KEY_3D_TRIPO` / `KEY_3D_MESHY`):** Optional on-demand `.glb` prop/character generation beyond the bundled and custom catalog.

---

## 6. Setting Up in Jira

### Option A — 1-Click Install (Judges & Jira Admins)
1. Open the **CareerForge Forge Installation Link** provided in the submission while signed in as a Jira Site Admin and install it onto your Jira Cloud site.
2. Open any Jira project (Space), click **More → CareerForge Studio** in the top project tab bar (or open any Jira issue → **Apps → CareerForge Simulation**).
3. In **Intake**, select your Jira project and issues, optionally drop an SOP `.md`/`.txt` file or slide link, click **Run PII Scrub & Extract**, answer the quick questions in Step 3, and click **Build simulation**.
4. Open **Simulations → Built from your Jira** and click **Play**.

### Option B — Optional API Keys & External Coding Agent (MCP)
1. In **CareerForge Studio → Catalog & Vault**, Jira admins can optionally store named API keys (Gemini, OpenAI, ElevenLabs, Tripo3D, or Meshy) in encrypted Forge storage. Keys are never shown back or exposed to AI agents.
2. To build simulations with an external coding agent (Antigravity, Kiro, Claude Code, or Cursor):
   * In **Atlassian Administration → Apps → Sites → Connected apps → CareerForge**, toggle CareerForge's MCP tools ON for external clients.
   * Copy the agent configuration snippet and build prompt from **Intake** or **Catalog & Vault**, connect to `https://mcp.atlassian.com/forge/3a01916a-9a4e-4d18-9431-8e5bca70c416`, and complete the Atlassian OAuth sign-in when prompted.

3. Follow [Agent Workflow & Local Player](#agent-workflow--local-player) below for MCP tool order, refinement (`Capture room`), and running the local live-AI player.

### Option C — Build, Verify & Deploy From Source
1. Install **Git** and **Node.js** (`^22.23.4` or `^24.22.1`, required by `@forge/cli@16.2.0`).
2. Create an Atlassian API token at [id.atlassian.com/manage-profile/security/api-tokens](https://id.atlassian.com/manage-profile/security/api-tokens), then log in:
   ```powershell
   npm install
   .\scripts\forge.ps1 login
   ```
3. Run checks, build, lint, and deploy to Forge production (spell out `--environment` in PowerShell):
   ```powershell
   npm run gen:contracts
   npm run typecheck
   npm --prefix static/app-ui run typecheck
   npm test
   npm run build
   npm run check:bundle
   .\scripts\forge.ps1 lint --environment production
   .\scripts\forge.ps1 deploy --environment production
   ```
   *(Optional: set encrypted `KEY_1` / `KEY_2` via `.\scripts\forge.ps1 variables set --encrypt KEY_1 --environment production` or `.\scripts\set-forge-variables.ps1 -Environment production` from an untracked local `keypool.env`.)*

---

## 7. Agent Workflow & Local Player

External coding harnesses drive the workflow over Atlassian Hosted Remote MCP while CareerForge supplies the scrubbed Workflow IR, progressive contracts, simulation design rules (`skills/intake-router/references/simulation-design-rules.md`), and 5-gate verification.

### Start with the destination
Use the destination stated by the user. If missing or ambiguous, ask **“Web app, localhost, or Forge inside Jira?”** and wait before extracting. Never infer `forge` just because the source work lives in Jira.

| Request | `deliveryTarget` | Expected Deliverable |
| :--- | :--- | :--- |
| Web app | `web` | Tested Vite/React web build (`static/app-ui/dist`) and exported private cartridge |
| Localhost | `localhost` | Verified cartridge running on the local live-AI player (`http://127.0.0.1:5194`) |
| Forge | `forge` | Verified simulation saved in Jira **CareerForge Studio → Simulations** |

### Build flow (MCP tools)
1. **`extract-jira-context-brief`**: Pass `deliveryTarget` plus `projectKey`/`issueKeys` or `useDemoWorkspace: true` (and optional `supplementalText` SOPs or `resumeDraftId`). Preserve all typed aliases (`[PERSON_1]`, `[CLIENT_A]`, `[HOST_1]`).
2. **`list-tier1-menu` & `list-secret-var-names`**: Verify role, OS skin, >=3 Gherkin tasks, and >=1 colleague. Reference Vault secrets only by `varName`.
3. **`fetch-tier2-skill-contract`**: Load only the modules needed (`intake-router,os-<skin>,inob-wiring,realistic-3d,<one occ-* or custom>`) with `draftId`. Use `search-resources` for literal searches across rules, templates, and 3D assets.
4. **Tailor & verify via `finalize-and-verify`**: Pass `draftId`, `domainPack`, and `patchJson` (preserving template predicates while tailoring every issue, artifact, reviewer, vivid `world.colorPalette`, unique NPC `badgeColor`s, `propLayout`, `80–2400` char personas, and grading rubric). Fix all grouped errors in one pass if `FAILED`.
5. **Refine visually**: Export verified JSON via `export-cartridge`, inspect the 3D scene via **Capture room**, refine placement/colors with `patchJson` if needed, and re-verify.

### MCP Client Config
```json
{
  "mcpServers": {
    "careerforge": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://mcp.atlassian.com/forge/3a01916a-9a4e-4d18-9431-8e5bca70c416"
      ]
    }
  }
}
```

### Live-AI Local Player (`static/app-ui` & `scripts/play-local.ts`)
Colleague conversations and active shift scoring require a genuine live AI connection (idle shifts cleanly score `0/100` `zero_activity`; missing AI keys surface an explicit connection error with Retry rather than scripted replies).

After building (`npm run build`), let local users choose how live AI is powered:
- **Server-side environment keys (`local`):** Set `CF_OPENAI_KEY` / `OPENAI_API_KEY` or `CF_GEMINI_KEY` / `GEMINI_API_KEY` in the server shell (never exposed to browser code) and run:
  ```powershell
  npm run play -- local
  ```
  Open the printed `http://127.0.0.1:5194/?brain=local` URL and load any verified `.json` export via **Open verified cartridge JSON**.
- **Authenticated Forge OAuth (`forge`):** Connects `scripts/play-local.ts` via `mcp-remote` OAuth to `play-colleague` and `grade-practice` on your Jira installation without storing API keys locally:
  ```powershell
  npm run play -- forge
  ```
  Open the printed `http://127.0.0.1:5194/?brain=forge` URL. (Only attempts played natively inside Jira can publish debrief scorecards back to Jira issues.)
