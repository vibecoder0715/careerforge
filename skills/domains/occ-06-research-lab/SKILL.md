---
name: occ-06-research-lab
description: Tier 2 CareerForge domain pack for Research Lab (Chem & Bio): Industry-standard wet lab with fume hood, centrifuge, PCR, spectrophotometer, pipettes, and LIMS notebook. Load only when the Tier 1 router selected occ-06-research-lab.
license: MIT
metadata:
  tier: "2"
  gradingMode: STRICT
  template: occ-06-research-lab.cartridge.json
---

# Research Lab (Chem & Bio) (`occ-06-research-lab`)

Industry-standard wet lab with fume hood, centrifuge, PCR, spectrophotometer, pipettes, and LIMS notebook.

## Domain rules
* **Default OS Skin:** `ubuntu` (or `windows`)
* **Required Apps:** `["explorer", "sheet", "docs", "mini_jira", "mail", "phone"]`
* **Realistic 3D Room:** `wet_research_lab_v1` (Anchors: `fume_hood`, `pcr_bench`, `centrifuge_station`, `lims_desk`)
* **Industry-Standard Apparatus Props:** `chemical_fume_hood`, `micro_centrifuge`, `pcr_thermocycler`, `uv_vis_spectrophotometer`, `micropipette_rack`, `biosafety_cabinet`
* **Grading Mode:** `STRICT` — Biosafety/PPE, reagent compatibility, control-sample validity, and LIMS audit trails are strictly verified.

## How to use this pack
1. Start from `occ-06-research-lab.cartridge.json` (returned with this contract). It already passes all 5 verification gates.
2. Enhance the starter tasks, files, mail and colleagues using the Workflow IR from `extract-jira-context-brief`: keep its typed aliases (`[PERSON_1]`, `[CLIENT_A]`, `[AMOUNT_1]`) exactly.
3. Keep `world.roomGlbId`, anchors and props inside `list-realistic-glb-catalog`. Keep secrets as `secretRef` names.
4. Keep task weights and competency weights summing to 100, with one root task and one `debrief_pass` task.
5. Grading mode: `STRICT`. Safety, policy and accuracy rules are enforced strictly.
6. Use `finalize-and-verify` with domainPack and patchJson. Deliver the requested Forge, localhost or web player.
