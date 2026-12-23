---
name: occ-07-mfg-logistics
description: Tier 2 CareerForge domain pack for Manufacturing, Materials & Logistics: Factory floor & warehouse with CNC/assembly QA, material testing, WMS inventory, and dispatch routing. Load only when the Tier 1 router selected occ-07-mfg-logistics.
license: MIT
metadata:
  tier: "2"
  gradingMode: STRICT
  template: occ-07-mfg-logistics.cartridge.json
---

# Manufacturing, Materials & Logistics (`occ-07-mfg-logistics`)

Factory floor & warehouse with CNC/assembly QA, material testing, WMS inventory, and dispatch routing.

## Domain rules
* **Default OS Skin:** `windows`
* **Required Apps:** `["sheet", "explorer", "mini_jira", "mail", "docs", "phone"]`
* **Realistic 3D Room:** `factory_floor_warehouse_v1` (Anchors: `qa_station`, `assembly_line`, `loading_dock`, `supervisor_kiosk`)
* **Industry Props:** `cnc_machine_prop`, `tensile_tester_prop`, `conveyor_belt_bay`, `wms_barcode_scanner`, `pallet_rack_bay`
* **Grading Mode:** `STRICT` — Material defect containment, automotive/factory QA hold, and logistics dispatch routing are strictly verified.

## How to use this pack
1. Start from `occ-07-mfg-logistics.cartridge.json` (returned with this contract). It already passes all 5 verification gates.
2. Enhance the starter tasks, files, mail and colleagues using the Workflow IR from `extract-jira-context-brief`: keep its typed aliases (`[PERSON_1]`, `[CLIENT_A]`, `[AMOUNT_1]`) exactly.
3. Keep `world.roomGlbId`, anchors and props inside `list-realistic-glb-catalog`. Keep secrets as `secretRef` names.
4. Keep task weights and competency weights summing to 100, with one root task and one `debrief_pass` task.
5. Grading mode: `STRICT`. Safety, policy and accuracy rules are enforced strictly.
6. Use `finalize-and-verify` with domainPack and patchJson. Deliver the requested Forge, localhost or web player.
