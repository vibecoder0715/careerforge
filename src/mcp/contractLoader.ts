// 2-Tier progressive contract provider.
//   Tier 1 (about 515 tokens, hard budget 520): core envelope, Gherkin rules, secret NAMES + traits, 1-line index of 11
//   domains + custom. Never dumps the 11 templates.
//   Tier 2 (on demand): only the requested OS / INOB / 3D / domain modules.

import { CONTRACT_FILES } from './contracts.generated';
import { GLB_CATALOG, catalogSummary, generatedRegistry } from '../catalog/glbCatalog';
import { PROVIDER_CAPABILITY, listSecretVarNames, providersFor, type Capability, type SecretMetadata, type SecretProvider } from '../vault/secretVault';
import { estimateTokens } from '../privacy/piiScrubber';
import type { SimulationCartridge } from '../types/cartridge';

export const DOMAIN_INDEX: Array<{ id: string; label: string; grading: 'STRICT' | 'SUPPORTIVE_PERMISSIVE' }> = [
  { id: 'occ-01-medical', label: 'Clinical exam + EHR, SOAP & allergy safety', grading: 'STRICT' },
  { id: 'occ-02-biz-sales-hr', label: 'Sales/HR/marketing pitch, CRM, discount policy', grading: 'STRICT' },
  { id: 'occ-03-it-cyber-ml-net', label: 'SOC/dev terminal, logs, networking, ML drift', grading: 'STRICT' },
  { id: 'occ-04-acc-finance', label: 'Ledger reconciliation, variance, audit memo', grading: 'STRICT' },
  { id: 'occ-05-mech-elec-eng', label: 'BOM tolerances, PCB faults, ECO sign-off', grading: 'STRICT' },
  { id: 'occ-06-research-lab', label: 'Wet lab PCR/QC controls, LIMS notebook', grading: 'STRICT' },
  { id: 'occ-07-mfg-logistics', label: 'Factory QA hold, dock dispatch reroute', grading: 'STRICT' },
  { id: 'occ-08-service-humanities', label: 'Counter/retail/promoter/counseling empathy', grading: 'SUPPORTIVE_PERMISSIVE' },
  { id: 'occ-09-nursing', label: 'Ward vitals, MAR hold, SBAR escalation', grading: 'STRICT' },
  { id: 'occ-10-management', label: 'Budget trade-offs, war room, board briefing', grading: 'STRICT' },
  { id: 'occ-11-fde', label: 'Customer discovery, API/webhook fix, exec demo', grading: 'STRICT' },
];
export const DOMAIN_IDS = DOMAIN_INDEX.map((d) => d.id);

const parsedTemplates = new Map<string, SimulationCartridge>();
export function domainTemplate(id: string): SimulationCartridge | null {
  if (!DOMAIN_IDS.includes(id)) return null;
  if (!parsedTemplates.has(id)) {
    const raw = CONTRACT_FILES[`domains/${id}/${id}.cartridge.json`];
    if (!raw) return null;
    parsedTemplates.set(id, JSON.parse(raw) as SimulationCartridge);
  }
  return JSON.parse(JSON.stringify(parsedTemplates.get(id)!)) as SimulationCartridge;
}

const stripFrontmatter = (md: string) => md.replace(/^---\n[\s\S]*?\n---\n+/, '').trim();

// One compact line per capability: which providers, which fields, which variables (and which are unset).
const SECRET_FIELDS: Record<Capability, string> = {
  llm: 'AI secretRef+fallbackSecretRefs',
  tts: 'voice ttsSecretRef+ttsFallbackSecretRefs',
  glb: '3d',
};
function secretLine(keys: SecretMetadata[], cap: Capability): string {
  const names = keys.filter((k) => PROVIDER_CAPABILITY[k.provider as SecretProvider] === cap).map((k) => `${k.varName}${k.configured ? '' : '(unset)'}`);
  return `${SECRET_FIELDS[cap]}(${providersFor(cap).join('|')}): ${names.join(' ') || 'none'}`;
}

export async function getTier1Menu() {
  const secrets = await listSecretVarNames();
  const menu = {
    tier: 1,
    envelope: 'schemaVersion "2.0"; id; title<=80; targetAudience company_intern|company_onboarding|university|secondary_school; domainPack; sourceJiraProject; sourceIssueKeys[]; world{roomGlbId,activePropIds[],screenMountPropId,colorPalette{primary,secondary,accent,wallTint,floorTint}}; osProfile; inobCharacters[1-6]{badgeColor}; tasks[2-36]; evaluatorConfig{secretRef,fallbackSecretRefs?,gradingMode,passingScore,competencies[3-5]{name,weight,rubricCriteria}}; buildSummaryReport<=900',
    gherkin: 'task{id,title,gherkin{given,when,then},triggerEvent,completionPredicate{stateKey,operator,expectedValue},dependsOn[],failureBranch{condition,nextState},successNextState,weight}. Whole-number weights sum 100 (tasks; competencies); >=1 root, >=1 debrief_pass, no cycles. Keep [PERSON_1]-style aliases.',
    secrets: `varName only. ${secretLine(secrets.availableKeys, 'llm')}; ${secretLine(secrets.availableKeys, 'tts')}; ${secretLine(secrets.availableKeys, 'glb')}. NPC=KEY_NPC_FAST eval=KEY_EVALUATOR`,
    modules: 'intake-router(full schema) os-windows os-macos os-ubuntu inob-wiring realistic-3d',
    domains: [...DOMAIN_INDEX.map((d) => `${d.id}: ${d.label}${d.grading === 'SUPPORTIVE_PERMISSIVE' ? ' (supportive)' : ''}`), 'custom: no template'],
    next: 'Ask if missing: web/localhost/forge, role, skin, tasks, colleague. search-resources; patchJson.',
  };
  // Many custom keys would push the menu past its budget: point to list-secret-var-names instead.
  if (estimateTokens(JSON.stringify(menu).length) > TIER1_TOKEN_BUDGET) {
    const configured = secrets.availableKeys.filter((k) => k.configured).length;
    menu.secrets = `varName only. ${secrets.availableKeys.length} keys (${configured} set): list-secret-var-names.elements says which fit AI, voice and 3D fields. NPC=KEY_NPC_FAST eval=KEY_EVALUATOR`;
  }
  return { ...menu, estimatedTokens: estimateTokens(JSON.stringify(menu).length) };
}
export const TIER1_TOKEN_BUDGET = 520;

const DOMAIN_ROOMS: Record<string, string[]> = {
  'occ-01-medical': ['clinical_exam_room_v1', 'surgical_suite_v1'],
  'occ-02-biz-sales-hr': ['corporate_boardroom_v1', 'sales_floor_v1'],
  'occ-03-it-cyber-ml-net': ['soc_engineering_pod_v1'],
  'occ-04-acc-finance': ['finance_office_v1'],
  'occ-05-mech-elec-eng': ['engineering_lab_bay_v1'],
  'occ-06-research-lab': ['wet_research_lab_v1'],
  'occ-07-mfg-logistics': ['factory_floor_warehouse_v1'],
  'occ-08-service-humanities': ['retail_counter_booth_v1', 'counseling_room_v1'],
  'occ-09-nursing': ['hospital_ward_bay_v1'],
  'occ-10-management': ['executive_war_room_v1'],
  'occ-11-fde': ['customer_war_room_v1'],
};

export interface Tier2Module { id: string; tokens: number; content: unknown }
export interface Tier2Result {
  tier: 2;
  loaded: Tier2Module[];
  errors: Array<{ id: string; fix: string }>;
  skippedDomainTemplates: number;
  totalTokens: number;
}

export async function fetchTier2Contracts(moduleIds: string): Promise<Tier2Result> {
  const ids = [...new Set(String(moduleIds ?? '').split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean))].slice(0, 8);
  const loaded: Tier2Module[] = [];
  const errors: Tier2Result['errors'] = [];
  const domains = ids.filter((i) => DOMAIN_IDS.includes(i));
  const push = (id: string, content: unknown) => loaded.push({ id, content, tokens: estimateTokens(typeof content === 'string' ? content.length : JSON.stringify(content).length) });
  let osLoaded = false;
  for (const id of ids) {
    if (id === 'intake-router') {
      push(id, {
        skill: stripFrontmatter(CONTRACT_FILES['intake-router/SKILL.md'] ?? ''),
        envelopeSchema: JSON.parse(CONTRACT_FILES['intake-router/references/core-envelope.schema.json'] ?? '{}'),
        simulationDesignRules: CONTRACT_FILES['intake-router/references/simulation-design-rules.md'] ?? '',
      });
    } else if (/^os-(windows|macos|ubuntu)$/.test(id) || id === 'os-desktop-config') {
      const skin = id.replace('os-', '');
      const spec = CONTRACT_FILES['os-desktop-config/references/vfs-events-spec.md'] ?? '';
      push(id, osLoaded ? { skin, note: 'OS contract already included above; only the skin differs.' } : { skin: ['windows', 'macos', 'ubuntu'].includes(skin) ? skin : 'any', skill: stripFrontmatter(CONTRACT_FILES['os-desktop-config/SKILL.md'] ?? ''), vfsEventsSpec: spec });
      osLoaded = true;
    } else if (id === 'inob-wiring') {
      push(id, { skill: stripFrontmatter(CONTRACT_FILES['inob-wiring/SKILL.md'] ?? ''), contract: CONTRACT_FILES['inob-wiring/references/inob-contract.md'] ?? '' });
    } else if (id === 'realistic-3d' || id === 'realistic-3d-assets') {
      const summary = catalogSummary('all', await generatedRegistry()) as { rooms: Array<{ id: string }>; props: Array<{ id: string; screen: boolean }>; characters: unknown[] };
      const wantRooms = domains.flatMap((d) => DOMAIN_ROOMS[d] ?? []);
      const templateProps = new Set(domains.flatMap((d) => domainTemplate(d)?.world.activePropIds ?? []));
      const rooms = wantRooms.length ? summary.rooms.filter((r) => wantRooms.includes(r.id)) : summary.rooms;
      const categories = new Set(['interiors', ...Array.from(templateProps, id => GLB_CATALOG.props[id]?.file.split('/')[1])].filter(Boolean));
      if (domains.includes('occ-02-biz-sales-hr')) categories.add('sales');
      const props = templateProps.size ? summary.props.filter((p) => templateProps.has(p.id) || p.screen || p.id.startsWith('gen_') || categories.has(GLB_CATALOG.props[p.id]?.file.split('/')[1])) : summary.props;
      push(id, { skill: stripFrontmatter(CONTRACT_FILES['realistic-3d-assets/SKILL.md'] ?? ''), rooms: rooms.map(r => ({ ...r, slots: GLB_CATALOG.rooms[r.id]?.slots })), props, characters: summary.characters, actions: Object.keys(GLB_CATALOG.actions), filteredFor: domains });
    } else if (DOMAIN_IDS.includes(id)) {
      push(id, { skill: stripFrontmatter(CONTRACT_FILES[`domains/${id}/SKILL.md`] ?? ''), starterCartridge: domainTemplate(id) });
    } else if (id === 'custom') {
      push(id, { path: 'zero-template', rule: 'No domain template loaded (0 domain tokens). Build every slot from the core envelope plus the os-*, inob-wiring and realistic-3d contracts. Pick any room from the catalog.' });
    } else {
      errors.push({ id, fix: `Unknown module. Valid: intake-router, os-windows, os-macos, os-ubuntu, inob-wiring, realistic-3d, ${DOMAIN_IDS.join(', ')}, custom.` });
    }
  }
  return {
    tier: 2,
    loaded,
    errors,
    skippedDomainTemplates: DOMAIN_IDS.length - domains.length,
    totalTokens: loaded.reduce((s, m) => s + m.tokens, 0),
  };
}
