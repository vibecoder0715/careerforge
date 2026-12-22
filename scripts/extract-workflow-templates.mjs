// Extracts the 11 occupation packs from ../WORKFLOW.md into skills/domains/occ-*/ verbatim:
//   SKILL.md (Agent Skills frontmatter + the WORKFLOW.md rule bullets) and <id>.cartridge.json.
// The only edit applied: occ-08 gets evaluatorConfig.gradingMode = SUPPORTIVE_PERMISSIVE, as its
// Section 0 row specifies (the WORKFLOW.md JSON omitted the field, which would default to STRICT).
// Re-run with: node scripts/extract-workflow-templates.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const workflow = fs.readFileSync(path.resolve(root, '..', 'WORKFLOW.md'), 'utf8').replace(/\r\n/g, '\n');
const domainsDir = path.join(root, 'skills', 'domains');

// Section 0 index rows.
const rows = [...workflow.matchAll(/^\| `(occ-\d{2}-[a-z0-9-]+)` \| \*\*(.+?)\*\* \| (.+?) \| `(STRICT|SUPPORTIVE_PERMISSIVE)` \|$/gm)].map((m) => ({
  id: m[1], title: m[2], summary: m[3].trim(), grading: m[4],
}));
if (rows.length !== 11) throw new Error(`Expected 11 Section 0 rows, found ${rows.length}`);

const sections = workflow.split(/^## Tier 2 Template \d+: /m).slice(1);
const out = [];
for (const section of sections) {
  const id = /^`(occ-\d{2}-[a-z0-9-]+)`/.exec(section)?.[1];
  if (!id) continue;
  const row = rows.find((r) => r.id === id);
  const bullets = /### `skills\/domains\/[^`]+\/SKILL\.md`\n([\s\S]*?)\n### Starter Cartridge Template/.exec(section)?.[1]?.trim() ?? '';
  const json = /```json\n([\s\S]*?)\n```/.exec(section)?.[1];
  if (!json) throw new Error(`No JSON template for ${id}`);
  const cartridge = JSON.parse(json);
  if (id === 'occ-08-service-humanities' && !cartridge.evaluatorConfig.gradingMode) {
    cartridge.evaluatorConfig = { secretRef: cartridge.evaluatorConfig.secretRef, gradingMode: 'SUPPORTIVE_PERMISSIVE', ...cartridge.evaluatorConfig };
  }
  const dir = path.join(domainsDir, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.cartridge.json`), JSON.stringify(cartridge, null, 2) + '\n');
  const description = `Tier 2 CareerForge domain pack for ${row.title}: ${row.summary} Load only when the Tier 1 router selected ${id}.`.slice(0, 1000);
  const skill = `---
name: ${id}
description: ${description.replace(/\n/g, ' ')}
license: MIT
metadata:
  tier: "2"
  gradingMode: ${row.grading}
  template: ${id}.cartridge.json
---

# ${row.title} (\`${id}\`)

${row.summary}

## Domain rules
${bullets}

## How to use this pack
1. Start from \`${id}.cartridge.json\` (returned with this contract). It already passes all 5 verification gates.
2. Replace the scenario with the Workflow IR from \`extract-jira-context-brief\`: keep its typed aliases (\`[PERSON_1]\`, \`[CLIENT_A]\`, \`[AMOUNT_1]\`) exactly.
3. Keep \`world.roomGlbId\`, anchors and props inside \`list-realistic-glb-catalog\`. Keep secrets as \`secretRef\` names.
4. Keep task weights and competency weights summing to 100, with one root task and one \`debrief_pass\` task.
5. Grading mode: \`${row.grading}\`.${row.grading === 'SUPPORTIVE_PERMISSIVE' ? ' The Layer 2 evaluator acts as a warm coach: credit effort, empathy and reasonable fixes, and phrase feedback as encouraging suggestions.' : ' Safety, policy and accuracy rules are enforced strictly.'}
6. Finish with \`finalize-and-verify\`.
`;
  fs.writeFileSync(path.join(dir, 'SKILL.md'), skill);
  out.push(id);
}
if (out.length !== 11) throw new Error(`Expected 11 templates, wrote ${out.length}`);

const readme = `# CareerForge Domain Packs — Tier 1 Master Index

Read only this index upfront (~420 tokens). Fetch ONE pack with \`fetch-tier2-skill-contract\`, or choose \`custom\` to skip every template (0 domain-template tokens).

| ID | Occupation Domain | Tier 1 Router Summary | Grading Mode |
| :--- | :--- | :--- | :--- |
${rows.map((r) => `| \`${r.id}\` | ${r.title} | ${r.summary} | \`${r.grading}\` |`).join('\n')}
| \`custom\` | Custom / zero-template | Jira workflow or policy that fits none of the 11 packs. Build every slot from the core envelope, OS, INOB and 3D contracts. | \`STRICT\` (or \`SUPPORTIVE_PERMISSIVE\` if asked) |
`;
fs.writeFileSync(path.join(domainsDir, 'README.md'), readme);
console.log(`Extracted ${out.length} domain packs: ${out.join(', ')}`);
