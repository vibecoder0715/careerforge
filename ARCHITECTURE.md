# CareerForge architecture

CareerForge is one Forge app for Jira. It reads Jira work, replaces every sensitive value with a typed alias before any AI call, compiles the work into a compact simulation cartridge (5-12 KB of JSON; the 11 templates are about 5 KB each), verifies it through five gates, and plays it in a 3D workplace inside Jira. Builds come from two places: the in-Jira compiler (Path A) or any MCP coding agent connected to the app's `rovo:mcp` server (Path B). Both use the same Forge actions and the same verifier.

```mermaid
flowchart TD
    subgraph S0["Stage 0 - Jira context and pre-AI privacy gate (0 LLM tokens)"]
        JIRA["Jira issues, ADF, comments<br/>POST /rest/api/3/search/jql (asUser)"]
        TWG["Teamwork Graph: jiraWorkItemHierarchy<br/>full ARIs ari:cloud:jira:cloudId:issue/id<br/>scope read:graph:issue:jira, empty graph = graceful"]
        DEMO["Sample Enterprise Workspace<br/>src/jira/demoSeeder.ts"]
        UP["Intake extras: SOP .md/.txt, Canva/PPTX link, spoken or typed brief"]
        SCRUB["Typed aliasing: src/privacy/piiScrubber.ts<br/>[PERSON_n] [CLIENT_X] [EMAIL_n] [HOST_n] [AMOUNT_n] [SECRET_n] ...<br/>Workflow IR + raw vs IR token telemetry"]
        JIRA --> SCRUB
        TWG --> SCRUB
        DEMO --> SCRUB
        UP --> SCRUB
    end

    subgraph S1["Stage 1 - Forge control plane"]
        VAULT["Secret vault: src/vault/secretVault.ts<br/>KVS getSecret > encrypted Forge variable > keypool.env (dev opt-in) > scripted fallback<br/>AI and browser see varName, provider, model, traits, configured only"]
        GEM["Gemini client: src/llm/gemini.ts<br/>x-goog-api-key header, ListModels pick cached 30 min<br/>default gemini-3.5-flash-lite, KEY_1 and KEY_2 fail over on 429/503/timeout"]
        ACT["10 Forge actions = rovo:mcp tools + rovo:agent actions<br/>src/mcp/actions.ts"]
        KVS[("Forge KVS<br/>draft:id, cartridge:id, cartridges:index,<br/>verify:latest, feed:events, attempt:id")]
        VAULT -.-> GEM
        SCRUB --> ACT
        ACT <--> KVS
    end

    subgraph S2["Stage 2 - progressive build"]
        EXT["External agent over MCP<br/>Kiro, Claude Code, Cursor, Antigravity"]
        ROVO["rovo:agent CareerForge Sim Architect<br/>+ 4 rovo:skill modules"]
        QC["In-Jira compiler: src/compiler/irCompiler.ts<br/>(resolver quickCompile)"]
        T1["Tier 1 menu (under 520 tokens, test-enforced)"]
        T2["Tier 2: only the requested contracts<br/>src/mcp/contracts.generated.ts"]
        EXT --> T1
        ROVO --> T1
        T1 --> T2
    end
    ACT <--> EXT
    ACT <--> ROVO

    subgraph S3["Stage 3 - finalize-and-verify (src/verifier)"]
        G["1 Zod schema<br/>2 assets, anchors, secretRefs, raw-key reject<br/>3 PII re-scan against the alias map<br/>4 task DAG: emitters, mutable keys, no cycles or orphans, every branch ends<br/>5 prompt caps + one live Brain-to-3D probe (gates 1-4 must pass first)"]
        ERR["One batched error list"]
        G -->|FAIL| ERR
        G -->|PASS| KVS
    end
    T2 --> G
    QC --> G
    ERR -.-> EXT

    subgraph S4["Stage 4 - Custom UI (static/app-ui), jira:projectPage + jira:issuePanel"]
        MGR["Noulette-style manager UI<br/>Intake, Privacy & Tokens, Execution Feed, Catalog & Vault, Simulations, Manual + tour"]
        STAGE["ThreeOfficeStage: GLB rooms, props, rigged characters (Meshopt)"]
        OS["OSDesktopShell: Windows, macOS, Ubuntu<br/>Mail, Files, Docs, Sheets, Board, Terminal, Phone, Presenter"]
        INOB["inobAdapter: SpeechArbiter, triggers, npcRespond, TTS, scripted fallback"]
        EVAL["Evaluator: Layer 1 deterministic Gherkin checks<br/>Layer 2 one rubric call via KEY_EVALUATOR"]
        MGR --> STAGE
        STAGE <--> OS
        STAGE <--> INOB
        OS --> EVAL
    end
    KVS --> MGR
    EVAL -->|"publishDebrief: ADF comment"| JIRA
```

## Where things live

| Area | Files |
| --- | --- |
| Forge entry points | `src/index.ts` (10 action handlers + Custom UI resolver), `manifest.yml` |
| Cartridge contract | `src/types/cartridge.ts` (Zod), `src/shared/osContract.ts` (OS events, mutable state keys, embed whitelist, INOB actions) |
| Privacy | `src/privacy/piiScrubber.ts`, `src/privacy/piiRescanner.ts`, `src/shared/secretPatterns.ts` |
| Jira | `src/jira/harvester.ts`, `src/jira/teamworkGraph.ts`, `src/jira/demoSeeder.ts`, `src/jira/debriefPoster.ts` |
| Keys and models | `src/vault/secretVault.ts`, `src/llm/gemini.ts` |
| Build and verify | `src/mcp/*`, `src/compiler/irCompiler.ts`, `src/verifier/*`, `skills/**` |
| Play time | `src/runtime/npcBridge.ts`, `src/runtime/aiEvaluator.ts`, `src/runtime/cartridgeRegistry.ts`, `src/shared/inobCore.ts`, `src/shared/evaluation.ts` |
| UI | `static/app-ui/src/{App.tsx, views, components, os, engine3d, evaluator, theme}` |
| Samples | `src/samples/sample-sales-cartridge.json`, `src/samples/sample-analyst-cartridge.json`, `skills/domains/occ-01..occ-11/*.cartridge.json` |

## Security model

- Raw keys never leave the backend. Resolvers and MCP tools return variable names and traits only. Gate 2 rejects any cartridge that contains a raw key pattern (including Google `AQ.` keys), and every error string passes through `redactSecrets`.
- PII aliasing runs before any model call. The alias map stays in Forge storage; the raw excerpt is returned only to the Studio UI owner. Gate 3 re-scans every built cartridge, and scorecard comments are scrubbed again before they are posted.
- Changing Vault secrets requires Jira admin (`/rest/api/3/mypermissions?permissions=ADMINISTER`).
- Egress is limited to the hosts in `permissions.external.fetch.backend`; iframes only to Canva, Google Docs and Office Online.
- `keypool.env` is read only when `CAREERFORGE_ALLOW_KEYPOOL=1` is set (local scripts). It is gitignored and `scripts/check-dist.mjs` fails the build if any keypool value or file reaches `dist`.
- Every LLM call has a total time budget (NPC 11.5 s, probe 16 s, evaluator 16 s) so a slow model plus failover still fits the 25 s Forge resolver limit. An auto-picked model that times out is skipped for 15 minutes. On any failure colleagues answer from their scripted reply tree and grading falls back to the deterministic layer.
- Caller identity comes only from the Forge platform context (`context.principal.accountId`, the second handler argument), never from LLM-supplied action inputs. Draft actions fail closed (`CALLER_UNKNOWN`) without it.
- Compiled cartridges are visible to their owner and to users with Browse on the source Jira project; sample-workspace builds are site-visible only when they contain no uploaded SOP or agent-written content. Harvests by issue key are restricted to one project.
- `evaluateAttempt` grades only a play session the server opened in `logPlayerEvent` (single use, duration and event span bounded by the server clock), so a crafted API call cannot score without playing.
- Cartridges are capped at 200 KB of UTF-8 JSON (KVS stores 240 KiB per value), checked before any paid live probe runs.

## Multiple APIs per element

Each element takes keys of one capability, and an agent can chain several providers:

| Element | Fields | Providers | Chain |
| --- | --- | --- | --- |
| Colleague dialogue | `inobCharacters[].secretRef`, `fallbackSecretRefs[<=3]` | Gemini, OpenAI (Responses API, `store: false`) | secretRef, its KEY_1/KEY_2 partner, then each fallback, on 429/503/timeout/missing key |
| Scorecard grading | `evaluatorConfig.secretRef`, `fallbackSecretRefs[<=3]` | Gemini, OpenAI | same; the deterministic Layer 1 score is last |
| Colleague voice | `inobCharacters[].ttsSecretRef`, `ttsFallbackSecretRefs[<=2]` | ElevenLabs | any failed key moves on; browser speech is last |
| 3D generation | `generate-realistic-3d-asset` `secretRef` | Tripo3D (v3 API), Meshy | the key that created a task also polls it |

`list-secret-var-names` returns `elements`, which names the variables that fit each element. Gate 2 and `wire-inob-characters` reject a key bound to the wrong element (`SECRET_PROVIDER_MISMATCH`, listing the variables that fit). Built-in variables keep their provider. A Jira admin can pin a model per variable in Catalog & Vault; otherwise the model is chosen from the provider's model list. OpenAI text-to-speech is not offered because OpenAI's Speech API models shut down on January 6, 2027.

## Verify locally

Run from `careerforge/` in PowerShell:

```powershell
npm install; npm --prefix static/app-ui install
npm test                      # vitest, 59 tests
npm run build                 # tsc + UI tsc + Vite + check-dist (< 100 MB, no Claude fonts, no keys)
npm run check:bundle          # the forge deploy webpack step, offline: compiles src/ and checks all 11 handlers are exported
$n = (Get-ChildItem .tools -Filter node.exe -Recurse | Select-Object -First 1).FullName
& $n scripts\forge-lint-local.mjs   # Forge CLI 16.2.0 lint, client-side rules (no login needed)
npm run verify:live           # 6 small Gemini calls with KEY_1/KEY_2 from ..\keypool.env, prints no key material
npm run benchmark             # Phase 7 A/B numbers on the sample workspace (0 LLM calls), writes BENCHMARK.md
```

`forge lint` with server-side rules needs `forge login`. The local CLI 16.2.0 needs Node 24.22.1 or newer; `scripts/forge.ps1` runs it with the portable Node in `.tools/` (dev only, gitignored).

## Deploy (needs your Atlassian account)

```powershell
cd careerforge
.\scripts\forge.ps1 login
.\scripts\forge.ps1 register            # replaces the placeholder app.id in manifest.yml
npm run build
.\scripts\set-forge-variables.ps1        # pipes KEY_1/KEY_2 from ..\keypool.env via --read-secret-value; never echoes
.\scripts\forge.ps1 deploy -e production
.\scripts\forge.ps1 install --site <your-site>.atlassian.net --product jira -e production
```

Then, in the Atlassian Developer Console, turn on Distribution > Sharing and generate the installation link. For Path B, open Atlassian Administration > Apps > Sites > your site > Connected apps > CareerForge and turn on its tools for external clients. The MCP URL is `https://mcp.atlassian.com/forge/<app-uuid>`, where the UUID comes from `app.id` after `forge register`.

## Credits

- UI layout and design tokens ported from Noulette (MIT); bundled images are credited in `static/app-ui/public/images/CREDITS.md`.
- Fonts: Source Serif 4, Inter, JetBrains Mono (SIL OFL 1.1, licences in `public/fonts`). No proprietary fonts are bundled.
- three.js (MIT), meshoptimizer decoder (MIT), lucide-react (ISC).
