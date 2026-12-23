---
name: occ-10-management
description: Tier 2 CareerForge domain pack for Project, Ops & General Management: Executive suite & war room with roadmaps, budget trade-offs, cross-team escalations, and board presentations. Load only when the Tier 1 router selected occ-10-management.
license: MIT
metadata:
  tier: "2"
  gradingMode: STRICT
  template: occ-10-management.cartridge.json
---

# Project, Ops & General Management (`occ-10-management`)

Executive suite & war room with roadmaps, budget trade-offs, cross-team escalations, and board presentations.

## Domain rules
* **Default OS Skin:** `macos` (or `windows`)
* **Required Apps:** `["sheet", "mini_jira", "mail", "docs", "phone", "presenter"]`
* **Realistic 3D Room:** `executive_war_room_v1` (Anchors: `exec_head_table`, `stakeholder_left`, `stakeholder_right`, `board_screen`)
* **Executive Workflows:** Scope vs. budget vs. timeline trade-offs, cross-functional blocker resolution, risk registers, and live executive boardroom presentations (Canva/PPTX + webcam + mic).
* **Grading Mode:** `STRICT` — Budget ceiling discipline, critical-path prioritization, and stakeholder alignment are strictly evaluated.

## How to use this pack
1. Start from `occ-10-management.cartridge.json` (returned with this contract). It already passes all 5 verification gates.
2. Enhance the starter tasks, files, mail and colleagues using the Workflow IR from `extract-jira-context-brief`: keep its typed aliases (`[PERSON_1]`, `[CLIENT_A]`, `[AMOUNT_1]`) exactly.
3. Keep `world.roomGlbId`, anchors and props inside `list-realistic-glb-catalog`. Keep secrets as `secretRef` names.
4. Keep task weights and competency weights summing to 100, with one root task and one `debrief_pass` task.
5. Grading mode: `STRICT`. Safety, policy and accuracy rules are enforced strictly.
6. Use `finalize-and-verify` with domainPack and patchJson. Deliver the requested Forge, localhost or web player.
