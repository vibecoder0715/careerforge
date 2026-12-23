---
name: occ-02-biz-sales-hr
description: Tier 2 CareerForge domain pack for Marketing, HR & Sales: Corporate office & boardroom with Canva/PPTX presenter, CRM, HRIS, and client/candidate pitching workflows. Load only when the Tier 1 router selected occ-02-biz-sales-hr.
license: MIT
metadata:
  tier: "2"
  gradingMode: STRICT
  template: occ-02-biz-sales-hr.cartridge.json
---

# Marketing, HR & Sales (`occ-02-biz-sales-hr`)

Corporate office & boardroom with Canva/PPTX presenter, CRM, HRIS, and client/candidate pitching workflows.

## Domain rules
* **Default OS Skin:** `macos` (or `windows`)
* **Required Apps:** `["mail", "explorer", "docs", "sheet", "mini_jira", "phone", "presenter"]`
* **Realistic 3D Room:** `corporate_boardroom_v1` (Anchors: `presenter_podium`, `meeting_table_1`, `meeting_table_2`, `desk_workstation`, `wall_screen`)
* **Full Corporate Suite:** Supports Canva/PPTX live webcam + mic pitching, CRM pipeline sheets, HR candidate screening rubrics, and marketing campaign ROI approval.

## How to use this pack
1. Start from `occ-02-biz-sales-hr.cartridge.json` (returned with this contract). It already passes all 5 verification gates.
2. Enhance the starter tasks, files, mail and colleagues using the Workflow IR from `extract-jira-context-brief`: keep its typed aliases (`[PERSON_1]`, `[CLIENT_A]`, `[AMOUNT_1]`) exactly.
3. Keep `world.roomGlbId`, anchors and props inside `list-realistic-glb-catalog`. Keep secrets as `secretRef` names.
4. Keep task weights and competency weights summing to 100, with one root task and one `debrief_pass` task.
5. Grading mode: `STRICT`. Safety, policy and accuracy rules are enforced strictly.
6. Use `finalize-and-verify` with domainPack and patchJson. Deliver the requested Forge, localhost or web player.
