---
name: intake-router
description: Tier 1 router for building CareerForge 3D workplace simulation cartridges from Jira. Use first whenever a user asks to turn Jira work, SOPs or policies into a simulation.
allowed-tools: extract-jira-context-brief list-tier1-menu list-secret-var-names fetch-tier2-skill-contract finalize-and-verify
license: MIT
---

# CareerForge Intake Router (Tier 1)

## Step 1: Read context (always first)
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
Choose one `occ-*` ID from the Tier 1 index, or `custom` when none fits. Then call `fetch-tier2-skill-contract` with only the modules you need, for example `intake-router,os-ubuntu,inob-wiring,realistic-3d,occ-03-it-cyber-ml-net` or `intake-router,os-macos,inob-wiring,realistic-3d,custom`. `intake-router` returns the full envelope schema. Never load unused domains.

## Step 4: Build and verify
Plan the slots as a harness-agnostic task manifest so the host decides single-stage or parallel work:
```json
[{"slot":"osProfile","parallel_safe":true,"depends_on":[]},
 {"slot":"world","parallel_safe":true,"depends_on":[]},
 {"slot":"inobCharacters","parallel_safe":true,"depends_on":["world"]},
 {"slot":"tasks","parallel_safe":false,"depends_on":["osProfile","inobCharacters"]}]
```
1. `configure-os-profile` stages `osProfile` and returns `taskContract` (every valid triggerEvent and stateKey).
2. `wire-inob-characters` stages `inobCharacters`. Every character MUST have a unique vivid 6-digit hex `badgeColor` (no greyscale or duplicate NPC colors). Anchors must belong to the room you pick. If your domain differs from the IR's `suggestedDomain`, pass it as `domainPack` here so the anchor check uses its room.
3. `finalize-and-verify` with the draftId (and `domainPack` if you changed it). Send `cartridgeJson` with `world` (MUST include `colorPalette` with distinct vivid `primary`, `secondary`, `accent`, `wallTint`, `floorTint`), `tasks`, `evaluatorConfig` and metadata, or omit it so the in-Jira compiler fills them from the Workflow IR and your domain. Staged slots are merged in. Gate 2 rejects monochrome, grey, or indistinct palettes.

Reference secrets only as variable names (`KEY_NPC_FAST`, `KEY_EVALUATOR`). Never write raw keys. `list-secret-var-names` returns `elements`: for colleague dialogue, grading, voice and 3D generation it names the fields, the providers that fit (Gemini or OpenAI for AI, ElevenLabs for voice, Tripo3D or Meshy for 3D) and the configured variables. Add `fallbackSecretRefs` (AI) or `ttsFallbackSecretRefs` (voice) to chain more keys.

If `finalize-and-verify` returns `FAILED`, fix every listed path in one pass and resubmit. Never weaken a task to pass.

## Step 5: Report
Reply in 4-6 sentences: done status, role and OS skin, Gherkin workflow summary, token savings %, next step (open CareerForge Studio in the Jira project sidebar, go to Simulations and press Play).
