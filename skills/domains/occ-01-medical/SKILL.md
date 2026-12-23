---
name: occ-01-medical
description: Tier 2 CareerForge domain pack for Medical & Clinical: Clinical exam room & EHR workstation for patient triage, diagnostics, lab review, and treatment sign-off. Load only when the Tier 1 router selected occ-01-medical.
license: MIT
metadata:
  tier: "2"
  gradingMode: STRICT
  template: occ-01-medical.cartridge.json
---

# Medical & Clinical (`occ-01-medical`)

Clinical exam room & EHR workstation for patient triage, diagnostics, lab review, and treatment sign-off.

## Domain rules
* **Default OS Skin:** `windows`
* **Required Apps:** `["mail", "explorer", "docs", "mini_jira", "phone", "presenter"]`
* **Realistic 3D Room:** `clinical_exam_room_v1` (Anchors: `doctor_desk`, `exam_bed`, `wall_monitor`, `doorway`)
* **Strict Clinical Invariants:** Never skip allergy/contraindication checks; all patient identifiers MUST use typed aliases (`[PATIENT_1]`, `[MRN_1]`).

## How to use this pack
1. Start from `occ-01-medical.cartridge.json` (returned with this contract). It already passes all 5 verification gates.
2. Enhance the starter tasks, files, mail and colleagues using the Workflow IR from `extract-jira-context-brief`: keep its typed aliases (`[PERSON_1]`, `[CLIENT_A]`, `[AMOUNT_1]`) exactly.
3. Keep `world.roomGlbId`, anchors and props inside `list-realistic-glb-catalog`. Keep secrets as `secretRef` names.
4. Keep task weights and competency weights summing to 100, with one root task and one `debrief_pass` task.
5. Grading mode: `STRICT`. Safety, policy and accuracy rules are enforced strictly.
6. Use `finalize-and-verify` with domainPack and patchJson. Deliver the requested Forge, localhost or web player.
