---
name: occ-03-it-cyber-ml-net
description: Tier 2 CareerForge domain pack for IT, CS, Cyber, ML/AI & Networking: Multi-OS dev/SOC workstation with terminal, packet/SIEM logs, ML eval notebooks, and Mini-Jira incident triage. Load only when the Tier 1 router selected occ-03-it-cyber-ml-net.
license: MIT
metadata:
  tier: "2"
  gradingMode: STRICT
  template: occ-03-it-cyber-ml-net.cartridge.json
---

# IT, CS, Cyber, ML/AI & Networking (`occ-03-it-cyber-ml-net`)

Multi-OS dev/SOC workstation with terminal, packet/SIEM logs, ML eval notebooks, and Mini-Jira incident triage.

## Domain rules
* **Default OS Skin:** `ubuntu`
* **Required Apps:** `["terminal", "explorer", "mini_jira", "mail", "docs", "phone"]`
* **Realistic 3D Room:** `soc_engineering_pod_v1` (Anchors: `dev_desk`, `server_rack`, `soc_wall_screen`, `pod_entrance`)
* **Supported Tracks:** Software/CS debugging, Cybersecurity SIEM/log triage, Networking (`netstat`/`iptables`/subnet routing), and ML/AI model drift evaluation.

## How to use this pack
1. Start from `occ-03-it-cyber-ml-net.cartridge.json` (returned with this contract). It already passes all 5 verification gates.
2. Enhance the starter tasks, files, mail and colleagues using the Workflow IR from `extract-jira-context-brief`: keep its typed aliases (`[PERSON_1]`, `[CLIENT_A]`, `[AMOUNT_1]`) exactly.
3. Keep `world.roomGlbId`, anchors and props inside `list-realistic-glb-catalog`. Keep secrets as `secretRef` names.
4. Keep task weights and competency weights summing to 100, with one root task and one `debrief_pass` task.
5. Grading mode: `STRICT`. Safety, policy and accuracy rules are enforced strictly.
6. Use `finalize-and-verify` with domainPack and patchJson. Deliver the requested Forge, localhost or web player.
