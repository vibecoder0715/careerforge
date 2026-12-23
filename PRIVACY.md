# Privacy Policy — CareerForge

**Last updated:** December 22, 2026  
**App Name:** CareerForge  
**Atlassian Forge App ID:** `ari:cloud:ecosystem::app/3a01916a-9a4e-4d18-9431-8e5bca70c416`  
**App Owner:** Tan Wee Sheng

## 1. Overview

CareerForge is an Atlassian Forge application for Jira Cloud that converts company workflows and Standard Operating Procedures (SOPs) into interactive Day-1 workplace simulations. CareerForge runs inside Atlassian's cloud infrastructure and is engineered to minimize exposure of sensitive data through deterministic redaction before external AI or MCP clients receive context.

## 2. Data We Access inside Atlassian

Depending on how you use CareerForge, the app uses the following Atlassian Forge permissions (`manifest.yml`):

- **Jira work data (`read:jira-work`, `write:jira-work`, `read:graph:issue:jira`):** Reads project-scoped Jira issues, statuses, transitions, and comments that you select for building a simulation, and (only when triggered by an administrator/user action) posts simulation debrief comments or updates back to Jira.
- **Atlassian Account Identifier (`accountId`):** Used solely inside Forge handlers to enforce draft ownership, single-use play session verification, and access control so users cannot overwrite or claim another user's simulation draft or session.
- **Uploaded SOP notes & simulation artifacts (`storage:app`):** Stores simulation drafts, compiled cartridges, virtual desktop profiles, scrubbed alias maps, execution telemetry, and player scorecards within Atlassian-managed Forge Storage (`@forge/kvs`).

## 3. Automated PII & Secret Scrubbing

Before any extracted Jira context or evaluation evidence is returned to external MCP (Model Context Protocol) clients or forwarded to third-party AI APIs, CareerForge runs a deterministic privacy scrubber inside Forge:

- Replaces Personally Identifiable Information (PII)—including names, email addresses, phone numbers, IP addresses, identification numbers, and internal URLs—with typed placeholders (such as `[PERSON_1]`, `[PROJECT_1]`, and `[EMAIL_1]`).
- Detects and redacts common secret token formats (14 secret patterns, including Atlassian, Gemini, OpenAI, ElevenLabs, Tripo3D, and Meshy keys).
- Secret variable names configured in the **Catalog & Vault** UI are exposed to MCP agents as variable names only—raw secret values are never returned to MCP responses or frontend clients.

## 4. Data Storage & Hosting ("No External Systems")

- **100% Atlassian-Managed Storage:** All application data, scrubbed briefs, simulation cartridges, and encrypted Bring Your Own Key (BYOK) API credentials are stored exclusively inside Atlassian's site-scoped **Forge Storage (`@forge/kvs`)** and Forge encrypted secrets.
- **No Developer-Owned Databases:** The app developer does not operate external servers or copy, log, or store Atlassian customer personal data or `accountId` values in third-party databases outside Atlassian Forge.

## 5. Third-Party AI Providers (BYOK — Bring Your Own Key)

CareerForge only contacts external AI services when an authorized administrator configures API keys in encrypted Forge environment variables or the in-app **Catalog & Vault**, and only sends PII-scrubbed prompts and synthetic simulation text (never raw customer data or Atlassian `accountId`s):

- **Google Gemini (`generativelanguage.googleapis.com`)** and **OpenAI (`api.openai.com`):** Used for AI colleague dialogue and two-layer trainee debrief scoring.
- **ElevenLabs (`api.elevenlabs.io`):** Optional text-to-speech synthesis for 3D colleague voices (if unconfigured, falls back locally to your browser's built-in SpeechSynthesis API).
- **Tripo3D (`api.tripo3d.ai`)** and **Meshy (`api.meshy.ai`):** Optional generation of 3D office props (GLB files) from text prompts.

Any data sent to a BYOK provider is governed by your organization's agreement and privacy policy with that chosen provider.

## 6. Data Retention & Deletion

- **Removing API keys:** Administrators can delete stored API keys at any time inside CareerForge Studio under **Catalog & Vault**.
- **Uninstalling the app:** Uninstalling CareerForge from your Atlassian Cloud site removes site access and triggers Atlassian's Forge platform storage cleanup lifecycle.
- **Sample Workspace:** Testing CareerForge with the built-in Sample Enterprise Workspace does not read your live Jira issues.

## 7. Contact

For questions, bug reports, or privacy inquiries regarding CareerForge, please contact **Tan Wee Sheng** via GitHub Issues: https://github.com/vibecoder0715/careerforge/issues.

## Portable practice files

Web and localhost builds return the verified simulation to the requesting assistant. Forge builds can opt into the same export. Files can contain business context, aliased names, issue keys, grading criteria and variable names. Review exports before sharing and keep them out of public repositories. Local imports stay in page memory. Practice scores are computed in the browser.
