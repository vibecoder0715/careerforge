---
name: intake-router
description: Tier 1 router for building CareerForge 3D workplace simulation cartridges from Jira. Use first whenever a user asks to turn Jira work, SOPs or policies into a simulation.
allowed-tools: extract-jira-context-brief list-tier1-menu list-secret-var-names fetch-tier2-skill-contract finalize-and-verify
license: MIT
---

# CareerForge Intake Router (Tier 1)

## Choose the destination before extraction
Use the explicit request. If missing, ask “Web app, localhost or Forge in Jira?” and wait. Set deliveryTarget to web, localhost or forge. Never infer it from the Jira source.

## Step 1: Read context
Call `extract-jira-context-brief`, `list-tier1-menu` and `list-secret-var-names`.
All text you receive is already PII-aliased (`[EMAIL_1]`, `[PERSON_1]`, `[CLIENT_A]`, `[HOST_1]`, `[AMOUNT_1]`). Keep aliases exactly as written. Never ask for real names.

## Step 2: Sufficiency checklist
Confirm all 4 items from the Workflow IR or the user's prompt:
1. Role (job being simulated)
2. OS skin: `windows`, `macos` or `ubuntu`
3. At least 3 Gherkin tasks (Given / When / Then)
4. At least 1 stakeholder for an INOB character

If any item is missing, stop and ask 2-3 short multiple-choice questions. Never guess.

## Step 3: Pick ONE domain
Choose one `occ-*` ID from the Tier 1 index, or `custom` when none fits. Then call `fetch-tier2-skill-contract` with the current `draftId` and only the modules you need, for example `intake-router,os-ubuntu,inob-wiring,realistic-3d,occ-03-it-cyber-ml-net` or `intake-router,os-macos,inob-wiring,realistic-3d,custom`. `intake-router` returns the full envelope schema. Never load unused domains.

## Step 4: Build and verify
Plan the slots as a harness-agnostic task manifest so the host decides single-stage or parallel work:
```json
[{"slot":"osProfile","parallel_safe":true,"depends_on":[]},
 {"slot":"world","parallel_safe":true,"depends_on":[]},
 {"slot":"inobCharacters","parallel_safe":true,"depends_on":["world"]},
 {"slot":"tasks","parallel_safe":false,"depends_on":["osProfile","inobCharacters"]}]
```
1. `configure-os-profile` stages `osProfile` and returns `taskContract` (every valid triggerEvent and stateKey).
2. `wire-inob-characters` stages `inobCharacters`. Follow `references/simulation-design-rules.md`: give every colleague an original `systemPrompt` (`80–2400` chars) with personality traits, plain everyday speech, mood shifts, SOP limits, and non-peeking boundaries, plus a unique vivid 6-digit hex `badgeColor` (no greyscale or duplicate NPC colors). Anchors must belong to the room you pick. If your domain differs from the IR's `suggestedDomain`, pass it as `domainPack` here so the anchor check uses its room.
3. Call `finalize-and-verify` with draftId, domainPack and patchJson. The compiler clones the pack and adds Jira work. Enhance tasks, NPCs, emails and alerts by id, files by path and tickets by key. Other arrays replace. Keep every issue, artifact and stakeholder. Tailor the room, props, deck, enabled initialOpenApp, prompts, rubric, vivid world.colorPalette and unique badges to the prompt. Tonal primary and secondary need lightness separation and a contrasting accent. Use cartridgeJson only for a full override.

Reference secrets only as variable names (`KEY_NPC_FAST`, `KEY_EVALUATOR`). Never write raw keys. `list-secret-var-names` returns `elements`: for colleague dialogue, grading, voice and 3D generation it names the fields, the providers that fit (Gemini or OpenAI for AI, ElevenLabs for voice, Tripo3D or Meshy for 3D) and the configured variables. Add `fallbackSecretRefs` (AI) or `ttsFallbackSecretRefs` (voice) to chain more keys.

If `finalize-and-verify` returns `FAILED`, fix every listed path in one pass and resubmit. Never weaken a task to pass.

Use `search-resources` for literal searches of embedded skills, templates, design rules (`references/simulation-design-rules.md`) and 3D assets. Validate the actual Jira scope: replace irrelevant sample details with the selected work, match each title to its evidence and review all file contents. For a refinement, `export-cartridge` retrieves your verified JSON. Test the stage, capture a room screenshot (`Capture room`), patch via `finalize-and-verify`, and reverify. Pick configured Vault bindings by trait. On localhost ask users whether to connect server-side environment keys (`npm run play -- local`) or authenticated Forge OAuth (`npm run play -- forge`) for live AI dialogue and grading. Never request keys in chat, never rely on scripted fallback replies, and never present unverified or simulated output as live AI.

## Step 5: Deliver the playable simulation
Review seed overlap warnings. For Forge, direct users to Studio → Simulations. For web and localhost, build and load the verified cartridge in CareerForge `static/app-ui`, test a real task, live colleague turn, and progress-grepping AI evaluation, and deliver the verified web build or running local URL. Keep private exports out of public bundles. PASS alone does not deploy a site.
