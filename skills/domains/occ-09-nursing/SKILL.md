---
name: occ-09-nursing
description: Tier 2 CareerForge domain pack for Nursing & Bedside Care: Hospital ward with vitals monitor, MAR medication safety checks, patient handoff (SBAR), and rapid escalation. Load only when the Tier 1 router selected occ-09-nursing.
license: MIT
metadata:
  tier: "2"
  gradingMode: STRICT
  template: occ-09-nursing.cartridge.json
---

# Nursing & Bedside Care (`occ-09-nursing`)

Hospital ward with vitals monitor, MAR medication safety checks, patient handoff (SBAR), and rapid escalation.

## Domain rules
* **Default OS Skin:** `windows`
* **Required Apps:** `["mail", "explorer", "docs", "mini_jira", "phone"]`
* **Realistic 3D Room:** `hospital_ward_bay_v1` (Anchors: `nursing_station`, `patient_bed_1`, `med_cart`, `ward_corridor`)
* **Industry Props:** `bedside_vitals_monitor`, `medication_cart_prop`, `iv_infusion_pump`, `nurse_workstation_pc`, `ward_phone`
* **Grading Mode:** `STRICT` — Medication Administration Record (MAR) 5-Rights verification, early deterioration recognition, and structured **SBAR** (Situation, Background, Assessment, Recommendation) handoff are strictly enforced.

## How to use this pack
1. Start from `occ-09-nursing.cartridge.json` (returned with this contract). It already passes all 5 verification gates.
2. Enhance the starter tasks, files, mail and colleagues using the Workflow IR from `extract-jira-context-brief`: keep its typed aliases (`[PERSON_1]`, `[CLIENT_A]`, `[AMOUNT_1]`) exactly.
3. Keep `world.roomGlbId`, anchors and props inside `list-realistic-glb-catalog`. Keep secrets as `secretRef` names.
4. Keep task weights and competency weights summing to 100, with one root task and one `debrief_pass` task.
5. Grading mode: `STRICT`. Safety, policy and accuracy rules are enforced strictly.
6. Use `finalize-and-verify` with domainPack and patchJson. Deliver the requested Forge, localhost or web player.
