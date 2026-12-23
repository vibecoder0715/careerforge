---
name: occ-08-service-humanities
description: Tier 2 CareerForge domain pack for Service, Retail, F&B, Promoters & Psych: Counter/POS, fast-food station, promoter booth, or counseling room focused on human interaction and empathy. Load only when the Tier 1 router selected occ-08-service-humanities.
license: MIT
metadata:
  tier: "2"
  gradingMode: SUPPORTIVE_PERMISSIVE
  template: occ-08-service-humanities.cartridge.json
---

# Service, Retail, F&B, Promoters & Psych (`occ-08-service-humanities`)

Counter/POS, fast-food station, promoter booth, or counseling room focused on human interaction and empathy.

## Domain rules
* **Default OS Skin:** `windows` (POS / Counter Kiosk Mode)
* **Required Apps:** `["docs", "mail", "mini_jira", "phone"]`
* **Realistic 3D Room:** `retail_counter_booth_v1` *(or `counseling_room_v1` for psychology/humanities)* (Anchors: `pos_counter`, `customer_queue`, `promo_booth`, `seating_area`)
* **CRITICAL GRADING MODE — `SUPPORTIVE_PERMISSIVE`:**
  * Unlike technical/clinical occupations, **DO NOT use stiff, rigid pass/fail grading.**
  * The Layer 2 AI Evaluator MUST act as a **warm, encouraging coach**: acknowledge the trainee's human empathy, highlight what they handled well in conversation, and offer **supportive, practical suggestions** for phrasing, active listening, or de-escalation rather than harsh deductions.
  * Lower `passingScore` threshold (`60`) with emphasis on effort, warmth, and constructive growth.

## How to use this pack
1. Start from `occ-08-service-humanities.cartridge.json` (returned with this contract). It already passes all 5 verification gates.
2. Enhance the starter tasks, files, mail and colleagues using the Workflow IR from `extract-jira-context-brief`: keep its typed aliases (`[PERSON_1]`, `[CLIENT_A]`, `[AMOUNT_1]`) exactly.
3. Keep `world.roomGlbId`, anchors and props inside `list-realistic-glb-catalog`. Keep secrets as `secretRef` names.
4. Keep task weights and competency weights summing to 100, with one root task and one `debrief_pass` task.
5. Grading mode: `SUPPORTIVE_PERMISSIVE`. The Layer 2 evaluator acts as a warm coach: credit effort, empathy and reasonable fixes, and phrase feedback as encouraging suggestions.
6. Use `finalize-and-verify` with domainPack and patchJson. Deliver the requested Forge, localhost or web player.
