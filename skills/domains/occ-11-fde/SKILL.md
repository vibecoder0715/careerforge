---
name: occ-11-fde
description: Tier 2 CareerForge domain pack for Forward Deployed Engineer (FDE): Customer war room combining discovery calls, live API/data integration debugging, rapid prototyping, and exec demos. Load only when the Tier 1 router selected occ-11-fde.
license: MIT
metadata:
  tier: "2"
  gradingMode: STRICT
  template: occ-11-fde.cartridge.json
---

# Forward Deployed Engineer (FDE) (`occ-11-fde`)

Customer war room combining discovery calls, live API/data integration debugging, rapid prototyping, and exec demos.

## Domain rules
* **Default OS Skin:** `ubuntu` (or `macos`)
* **Required Apps:** `["terminal", "explorer", "docs", "mini_jira", "mail", "phone", "presenter"]`
* **Realistic 3D Room:** `customer_war_room_v1` (Anchors: `fde_desk`, `client_cto_seat`, `demo_screen`, `whiteboard_wall`)
* **Hybrid FDE Scope:** Combines **customer discovery** (translating messy client pain into concrete specs), **live hands-on technical integration** (debugging webhook/schema payloads in Terminal), and **rapid executive demo** on the room screen.
* **Grading Mode:** `STRICT` — Must satisfy both technical integration accuracy AND clear, jargon-free customer value communication.

## How to use this pack
1. Start from `occ-11-fde.cartridge.json` (returned with this contract). It already passes all 5 verification gates.
2. Enhance the starter tasks, files, mail and colleagues using the Workflow IR from `extract-jira-context-brief`: keep its typed aliases (`[PERSON_1]`, `[CLIENT_A]`, `[AMOUNT_1]`) exactly.
3. Keep `world.roomGlbId`, anchors and props inside `list-realistic-glb-catalog`. Keep secrets as `secretRef` names.
4. Keep task weights and competency weights summing to 100, with one root task and one `debrief_pass` task.
5. Grading mode: `STRICT`. Safety, policy and accuracy rules are enforced strictly.
6. Use `finalize-and-verify` with domainPack and patchJson. Deliver the requested Forge, localhost or web player.
