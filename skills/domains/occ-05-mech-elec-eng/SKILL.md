---
name: occ-05-mech-elec-eng
description: Tier 2 CareerForge domain pack for Mechanical & Electrical Engineering: Engineering bay with CAD/schematic viewer, multimeter/oscilloscope telemetry, BOM sheets, and tolerance checks. Load only when the Tier 1 router selected occ-05-mech-elec-eng.
license: MIT
metadata:
  tier: "2"
  gradingMode: STRICT
  template: occ-05-mech-elec-eng.cartridge.json
---

# Mechanical & Electrical Engineering (`occ-05-mech-elec-eng`)

Engineering bay with CAD/schematic viewer, multimeter/oscilloscope telemetry, BOM sheets, and tolerance checks.

## Domain rules
* **Default OS Skin:** `windows` (or `ubuntu` for embedded firmware)
* **Required Apps:** `["explorer", "sheet", "docs", "terminal", "mini_jira", "phone"]`
* **Realistic 3D Room:** `engineering_lab_bay_v1` (Anchors: `cad_workstation`, `test_bench`, `oscilloscope_rack`, `bay_door`)
* **Industry Apparatus Props:** `oscilloscope_prop`, `digital_multimeter`, `caliper_set`, `pcb_prototype_rig`, `cad_wall_display`
* **Grading Mode:** `STRICT` — Tolerance specs, voltage/current safety limits, and BOM revision accuracy are strictly enforced.

## How to use this pack
1. Start from `occ-05-mech-elec-eng.cartridge.json` (returned with this contract). It already passes all 5 verification gates.
2. Enhance the starter tasks, files, mail and colleagues using the Workflow IR from `extract-jira-context-brief`: keep its typed aliases (`[PERSON_1]`, `[CLIENT_A]`, `[AMOUNT_1]`) exactly.
3. Keep `world.roomGlbId`, anchors and props inside `list-realistic-glb-catalog`. Keep secrets as `secretRef` names.
4. Keep task weights and competency weights summing to 100, with one root task and one `debrief_pass` task.
5. Grading mode: `STRICT`. Safety, policy and accuracy rules are enforced strictly.
6. Use `finalize-and-verify` with domainPack and patchJson. Deliver the requested Forge, localhost or web player.
