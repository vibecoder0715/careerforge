---
name: occ-04-acc-finance
description: Tier 2 CareerForge domain pack for Accounting & Finance: Financial workstation with formula-driven spreadsheets, general ledger, invoice reconciliation, and audit compliance. Load only when the Tier 1 router selected occ-04-acc-finance.
license: MIT
metadata:
  tier: "2"
  gradingMode: STRICT
  template: occ-04-acc-finance.cartridge.json
---

# Accounting & Finance (`occ-04-acc-finance`)

Financial workstation with formula-driven spreadsheets, general ledger, invoice reconciliation, and audit compliance.

## Domain rules
* **Default OS Skin:** `windows`
* **Required Apps:** `["sheet", "explorer", "mail", "docs", "mini_jira", "phone"]`
* **Realistic 3D Room:** `finance_office_v1` (Anchors: `analyst_desk`, `audit_table`, `wall_dashboard`)
* **Spreadsheet Invariants:** Must include real editable CSV/formula spreadsheets (`SheetApp.tsx`) for ledger reconciliation, variance checks, and audit sign-off.

## How to use this pack
1. Start from `occ-04-acc-finance.cartridge.json` (returned with this contract). It already passes all 5 verification gates.
2. Enhance the starter tasks, files, mail and colleagues using the Workflow IR from `extract-jira-context-brief`: keep its typed aliases (`[PERSON_1]`, `[CLIENT_A]`, `[AMOUNT_1]`) exactly.
3. Keep `world.roomGlbId`, anchors and props inside `list-realistic-glb-catalog`. Keep secrets as `secretRef` names.
4. Keep task weights and competency weights summing to 100, with one root task and one `debrief_pass` task.
5. Grading mode: `STRICT`. Safety, policy and accuracy rules are enforced strictly.
6. Use `finalize-and-verify` with domainPack and patchJson. Deliver the requested Forge, localhost or web player.
