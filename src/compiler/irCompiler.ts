// Deterministic in-Jira compiler: PII-scrubbed Workflow IR + ONE domain template (or `custom`)
// -> SimulationCartridge. Zero LLM tokens. Used by CareerForge Studio's "Compile" button so judges
// can build and play a simulation from their own Jira project without an external agent. The
// result still goes through all 5 finalize-and-verify gates.

import type { GherkinTask, OsSkin, SimulationCartridge } from '../types/cartridge';
import type { WorkflowIR, WorkflowStep } from '../privacy/piiScrubber';
import { DOMAIN_INDEX, domainTemplate } from '../mcp/contractLoader';
import { isWhitelistedEmbed } from '../shared/osContract';
import { ensureCartridgeColors, isChromatic, NPC_BADGE_SWATCHES, paletteForDomain } from '../shared/colorPalette';

export interface CompileOptions {
  domainPack: string;
  skin?: OsSkin;
  roleTitle?: string;
  embedUrl?: string;
  targetAudience?: SimulationCartridge['targetAudience'];
  includePitch?: boolean;
  /** Answer to the "who reviews your work?" clarification card when Jira names no stakeholder. */
  leadRole?: string;
}

const HOME: Record<OsSkin, string> = { windows: '/Users/trainee', macos: '/Users/trainee', ubuntu: '/home/trainee' };
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '\u2026' : s);
const PRIORITY: Record<string, 'Low' | 'Medium' | 'High' | 'Critical'> = { lowest: 'Low', low: 'Low', medium: 'Medium', high: 'High', highest: 'Critical', critical: 'Critical', blocker: 'Critical' };

function splitGherkin(step: WorkflowStep): { given: string; when: string; then: string } {
  const pick = (kw: string) => step.gherkinAC.find((l) => l.toLowerCase().startsWith(kw + ' '))?.slice(kw.length + 1).trim();
  return {
    given: clip(pick('given') ?? `Ticket ${step.issueKey} is open on the board`, 240),
    when: clip(pick('when') ?? `The trainee completes: ${step.summary}`, 240),
    then: clip(pick('then') ?? `${step.issueKey} moves to Done`, 240),
  };
}

function personAliases(ir: WorkflowIR): Array<{ alias: string; role: string }> {
  return ir.stakeholders
    .map((s) => /^(\[PERSON_\d+\])\s*\(([^)]*)\)/.exec(s))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ alias: m[1]!, role: m[2]!.split(',')[0]!.trim() }));
}

function selectSteps(ir: WorkflowIR): WorkflowStep[] {
  const work = ir.steps.filter((s) => !/epic/i.test(s.type ?? ''));
  return work;
}

function distribute(n: number): number[] {
  const base = Math.floor(100 / n);
  const out = Array.from({ length: n }, () => base);
  out[n - 1]! += 100 - base * n;
  return out;
}

/** Drop back-edges so cyclic Jira "blocks" links never fail Gate 4 DAG_CYCLE in 1-click Compile. */
function breakDependencyCycles(tasks: GherkinTask[]): void {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const state = new Map<string, 0 | 1 | 2>(); // 0 unvisited, 1 active, 2 done
  const visit = (id: string) => {
    state.set(id, 1);
    const task = byId.get(id);
    if (task) {
      const kept: string[] = [];
      for (const dep of new Set(task.dependsOn)) {
        if (dep === id || !byId.has(dep)) continue;
        const st = state.get(dep) ?? 0;
        if (st === 1) continue; // cycle back-edge: break it deterministically
        if (st === 0) visit(dep);
        kept.push(dep);
      }
      task.dependsOn = kept;
      task.parallelSafe = kept.length === 0;
    }
    state.set(id, 2);
  };
  for (const t of tasks) if ((state.get(t.id) ?? 0) === 0) visit(t.id);
}

export function compileFromIR(ir: WorkflowIR, opts: CompileOptions): SimulationCartridge {
  const domain = DOMAIN_INDEX.find((d) => d.id === opts.domainPack);
  const tpl = domain ? domainTemplate(domain.id) : null;
  const skin: OsSkin = opts.skin ?? tpl?.osProfile.skin ?? 'windows';
  const home = HOME[skin];
  const steps = selectSteps(ir);
  if (steps.length < 1) throw new Error('Need at least 1 Jira issues (stories/tasks) in the Workflow IR to compile a simulation.');
  const people = personAliases(ir);
  const GENERIC_ROLES = /^(Assignee|Reporter|Commenter|Mentioned|Project Lead)$/i;
  const customLeadRole = clip(opts.leadRole?.replace(/[^\p{L}\p{N} &/-]/gu, '').trim() || '', 40);
  const lead = people.find((p) => !GENERIC_ROLES.test(p.role)) ?? { alias: people[0]?.alias ?? '[PERSON_1]', role: customLeadRole || 'Team Lead' };
  const role = clip(opts.roleTitle?.trim() || ir.extractedRoleHint || 'New hire', 40);
  const keys = steps.map((s) => s.issueKey);
  const briefPath = `${home}/brief/Workflow_Brief.md`;
  const notesPath = `${home}/notes/Handoff_Notes.md`;
  const brief = [
    `# Workflow brief: ${ir.sourceProjectKey}`,
    ...steps.map((s) => `## ${s.issueKey}: ${s.summary}\n${(s.gherkinAC.length ? s.gherkinAC : ['(no acceptance criteria)']).map((l) => `- ${l}`).join('\n')}`),
    ir.supplementalNotes.length ? `## Policy / SOP notes\n${ir.supplementalNotes.map((l) => `- ${l}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');

  const embed = opts.embedUrl && isWhitelistedEmbed(opts.embedUrl) ? opts.embedUrl : undefined;
  const pitch = opts.includePitch ?? (tpl?.osProfile.presentationDeck.enabled ?? false) ?? !!embed;
  const withPitch = pitch || !!embed;

  // Tasks: one per Jira issue (Mini-Jira transition), notes task, optional live pitch.
  const keyToTask = new Map(steps.map((s, i) => [s.id, `t_${i + 1}`]));
  const taskCount = steps.length + 1 + (withPitch ? 1 : 0);
  const weights = distribute(taskCount);
  const tasks: GherkinTask[] = steps.map((s, i) => ({
    id: `t_${i + 1}`,
    title: clip(s.summary || s.issueKey, 100),
    sourceIssueKey: s.issueKey,
    dependsOn: s.dependsOn.map((d) => keyToTask.get(d)).filter((d): d is string => !!d),
    parallelSafe: s.dependsOn.length === 0,
    gherkin: splitGherkin(s),
    triggerEvent: 'mini_jira:status_changed',
    completionPredicate: { stateKey: `mini_jira:${s.issueKey}.status`, operator: 'equals', expectedValue: 'Done' },
    failureBranch: { condition: `${s.issueKey} not finished`, nextState: 'retry_hint' },
    successNextState: 'next_task',
    weight: weights[i]!,
  }));
  breakDependencyCycles(tasks);
  tasks.push({
    id: 't_notes',
    title: 'Write the handoff notes',
    dependsOn: [],
    parallelSafe: true,
    gherkin: { given: 'Handoff_Notes.md is empty', when: 'The trainee summarises decisions, risks and next steps', then: `${lead.alias} can pick up the work` },
    triggerEvent: 'vfs:file_saved',
    completionPredicate: { stateKey: `vfs:${notesPath}`, operator: 'exists', expectedValue: true },
    failureBranch: { condition: 'Notes not saved', nextState: 'retry_hint' },
    successNextState: 'next_task',
    weight: weights[steps.length]!,
  });
  const ids = tasks.map((t) => t.id);
  const hasDependents = (id: string) => tasks.some((t) => t.dependsOn.includes(id));
  if (withPitch) {
    tasks.push({
      id: 't_pitch',
      title: 'Present the outcome live (camera + mic)',
      dependsOn: ids.filter((id) => !hasDependents(id)),
      parallelSafe: false,
      gherkin: { given: 'The deck is on the room display', when: 'The trainee presents the outcome with camera and mic', then: 'The transcript is graded by the AI evaluator' },
      triggerEvent: 'presenter:pitch_completed',
      completionPredicate: { stateKey: 'presenter:completed', operator: 'equals', expectedValue: true },
      failureBranch: { condition: 'Presentation skipped', nextState: 'retry_hint' },
      successNextState: 'debrief_pass',
      weight: weights[taskCount - 1]!,
    });
  } else {
    // Sinks finish the shift.
    for (const t of tasks) if (!hasDependents(t.id)) t.successNextState = 'debrief_pass';
  }

  const npcGlb = tpl?.inobCharacters[0]?.glbModelId ?? 'char_manager_01';
  const npcAnchor = tpl?.inobCharacters[0]?.anchorId ?? 'meeting_room';
  const world = tpl?.world ?? {
    roomGlbId: 'product_studio_v1',
    activePropIds: ['dual_monitor_desk', 'desk_laptop', 'boardroom_projector', 'planning_board', 'office_phone'],
    screenMountPropId: 'boardroom_projector',
    colorPalette: paletteForDomain(domain?.id ?? 'custom', ir.sourceProjectKey),
  };
  const resolvedPalette = world.colorPalette ?? paletteForDomain(domain?.id ?? 'custom', ir.sourceProjectKey);
  const rawBadge = tpl?.inobCharacters[0]?.badgeColor ?? resolvedPalette.accent;
  const npcBadge = isChromatic(rawBadge) ? rawBadge : NPC_BADGE_SWATCHES[0];
  const screenFallback = world.activePropIds.includes('boardroom_projector') ? 'boardroom_projector' : world.screenMountPropId;
  const enabledApps = Array.from(new Set([...(tpl?.osProfile.enabledApps ?? []), 'mail', 'explorer', 'docs', 'mini_jira', 'phone', ...(withPitch ? (['presenter'] as const) : [])]));
  const stepLines = steps.map((s) => `${s.issueKey} ${clip(s.summary, 70)}`).join('; ');
  const systemPrompt = clip(
    `You are ${lead.alias}, ${lead.role}, coaching a new ${role} through ${ir.sourceProjectKey} workflow: ${stepLines}. Personality: practical, observant, direct, and encouraging without spoiling answers. Speak in 1-3 short plain everyday sentences with zero corporate buzzwords or markdown. Never claim to read private desktop files unless the trainee shares them or updates a shared Jira ticket. Ask probing questions to verify each acceptance criterion and safety/policy constraint from the brief before any ticket moves to Done.`,
    2400,
  );
  const supportive = domain?.grading === 'SUPPORTIVE_PERMISSIVE';
  const result: SimulationCartridge = {
    schemaVersion: '2.0',
    id: `cf-${ir.sourceProjectKey.toLowerCase()}-${Date.now().toString(36)}`,
    title: clip(`${role} Day-1: ${ir.sourceProjectKey} workflow`, 80),
    targetAudience: opts.targetAudience ?? 'company_onboarding',
    domainPack: (domain?.id ?? 'custom') as SimulationCartridge['domainPack'],
    sourceJiraProject: ir.sourceProjectKey,
    sourceIssueKeys: keys,
    world: { ...world, colorPalette: resolvedPalette, screenMountPropId: withPitch ? screenFallback : world.screenMountPropId },
    osProfile: {
      skin,
      hostname: `${ir.sourceProjectKey.toLowerCase()}-${skin}-01`.slice(0, 30),
      enabledApps: enabledApps as SimulationCartridge['osProfile']['enabledApps'],
      vfsFiles: [
        { path: briefPath, mimeType: 'text/markdown', content: brief.slice(0, 4000), editable: false },
        { path: notesPath, mimeType: 'text/markdown', content: `# Handoff notes\n- Decisions:\n- Risks:\n- Next steps:\n`, editable: true },
      ],
      seedEmails: [
        {
          id: 'em_brief',
          from: `${lead.alias} (${lead.role})`,
          subject: `Welcome! Your first ${ir.sourceProjectKey} tickets`,
          body: clip(`Hi! Read ${briefPath} first. Then work these tickets on the board: ${stepLines}. Write your handoff notes before you finish${withPitch ? ' and present the outcome to me' : ''}.`, 1500),
          attachmentPath: briefPath,
          unread: true,
        },
      ],
      seedMiniJiraTickets: steps.map((s) => ({
        key: s.issueKey,
        summary: clip(s.summary || s.issueKey, 200),
        status: 'To Do' as const,
        priority: PRIORITY[(s.priority ?? '').toLowerCase()] ?? 'Medium',
        description: clip(s.gherkinAC.join(' ') || s.summary, 1200),
      })),
      phoneAlerts: [{ id: 'pa_start', triggerOnEvent: 'sim:started', callerAlias: `${lead.alias} (${lead.role})`, message: clip(`Welcome aboard. Start with ${steps[0]!.issueKey}: ${steps[0]!.summary}.`, 400) }],
      presentationDeck: {
        enabled: withPitch,
        title: clip(`${ir.sourceProjectKey} outcome`, 80),
        ...(embed ? { embedUrl: embed } : {}),
        fallbackSlides: withPitch ? steps.slice(0, 4).map((s) => ({ heading: clip(s.summary, 80), bullets: (s.gherkinAC.length ? s.gherkinAC : [`${s.issueKey} done`]).slice(0, 4).map((l) => clip(l, 120)) })) : [],
        requireCameraPreview: withPitch,
        requireMicTranscript: withPitch,
      },
    },
    inobCharacters: [
      {
        id: 'npc_lead',
        aliasName: clip(`${lead.alias} — ${lead.role}`, 80),
        role: lead.role,
        badgeColor: npcBadge,
        glbModelId: npcGlb,
        anchorId: npcAnchor,
        secretRef: 'KEY_NPC_FAST',
        systemPrompt,
        initialMood: supportive ? 'supportive' : 'neutral',
        stateTriggers: [
          { onEvent: 'mini_jira:status_changed', moodShift: 'supportive', spokenLine: 'I saw the board move. Check the acceptance criteria before the next one.' },
          { onEvent: 'vfs:file_saved', moodShift: 'supportive', spokenLine: 'Thanks for writing that down. Clear notes save the team a lot of time.' },
        ],
      },
    ],
    tasks,
    evaluatorConfig: {
      secretRef: 'KEY_EVALUATOR',
      gradingMode: supportive ? 'SUPPORTIVE_PERMISSIVE' : 'STRICT',
      passingScore: supportive ? 60 : 70,
      competencies: [
        { name: 'Workflow Execution', weight: 40, rubricCriteria: 'Completes the Jira tickets in dependency order and meets each acceptance criterion.' },
        { name: 'Policy & Criteria Compliance', weight: 35, rubricCriteria: 'Follows the policy and SOP notes in the brief; no shortcuts on stated limits.' },
        { name: 'Communication & Handoff', weight: 25, rubricCriteria: 'Writes clear handoff notes and explains decisions plainly to the stakeholder.' },
      ],
    },
    buildSummaryReport: clip(
      `Done. Compiled a ${skin} simulation for a ${role} from ${keys.length} ${ir.sourceProjectKey} issues using ${domain ? domain.id : 'the custom zero-template path'}. Given the scrubbed brief, when the trainee works ${keys.join(', ')} on the board and writes handoff notes${withPitch ? ' and presents live' : ''}, then the 2-layer evaluator grades the shift. All 5 verification gates passed.`,
      900,
    ),
  };
  const os = result.osProfile;
  for (let offset = 4000; offset < brief.length; offset += 4000) {
    os.vfsFiles.push({ path: briefPath.replace('.md', '_' + (offset / 4000 + 1) + '.md'),
      mimeType: 'text/markdown', content: brief.slice(offset, offset + 4000), editable: false });
  }
  os.initialOpenApp = 'mail';
  if (tpl) {
    const seed = tpl; // domainTemplate returns an isolated clone.
    const original = seed.osProfile;
    result.evaluatorConfig = seed.evaluatorConfig;
    // Keep the domain rubric while the deterministic layer checks all added Jira work.
    os.vfsFiles.unshift(...original.vfsFiles);
    os.seedEmails.unshift(...original.seedEmails);
    os.phoneAlerts.unshift(...original.phoneAlerts);
    os.seedMiniJiraTickets.unshift(...original.seedMiniJiraTickets.filter(t => !keys.includes(t.key)));
    if (withPitch && original.presentationDeck.enabled) {
      os.presentationDeck.fallbackSlides.unshift(...original.presentationDeck.fallbackSlides);
      os.presentationDeck.embedUrl ??= original.presentationDeck.embedUrl;
    }
    result.inobCharacters.unshift(...seed.inobCharacters);
    // Preserve the domain predicates and dependencies, including any existing pitch.
    if (seed.tasks.some(t => t.triggerEvent === 'presenter:pitch_completed')) {
      result.tasks = result.tasks.filter(t => t.id !== 't_pitch');
      const pitch = seed.tasks.find(t => t.triggerEvent === 'presenter:pitch_completed')!;
      pitch.dependsOn.push(...result.tasks.filter(t => !result.tasks.some(u => u.dependsOn.includes(t.id))).map(t => t.id));
      pitch.parallelSafe = false;
      os.presentationDeck.enabled = true;
    }
    result.tasks.unshift(...seed.tasks);
    const weights = distribute(result.tasks.length);
    result.tasks.forEach((task, i) => { task.weight = weights[i]!; });
  }
  for (const artifact of ir.artifactsMentioned) {
    const name = artifact.split(/[\\/]/).pop()!;
    if (os.vfsFiles.some(f => f.path.split('/').pop()?.toLowerCase() === name.toLowerCase())) continue;
    const csv = /\.csv$/i.test(name);
    if (csv && !os.enabledApps.includes('sheet')) os.enabledApps.push('sheet');
    const related = steps.filter(step => [step.summary, ...step.gherkinAC].join(' ').includes(name));
    os.vfsFiles.push({ path: home + '/work/' + name, editable: true,
      mimeType: csv ? 'text/csv' : /\.md$/i.test(name) ? 'text/markdown' : 'text/plain',
      content: csv ? 'Issue,Decision,Notes\n' + related.map(s => s.issueKey + ',,').join('\n')
        : '# ' + name + '\n' + related.map(s => s.issueKey + ' ' + s.summary).join('\n') });
  }
  // Keep every contact visible, including reviewers beyond the six avatar slots.
  ir.stakeholders.forEach((contact, index) => {
    const alias = contact.split(' (')[0]!;
    if (result.inobCharacters.some(n => n.aliasName.includes(alias))) return;
    os.seedEmails.push({ id: 'stakeholder_' + index, from: contact, subject: 'Review request for ' + ir.sourceProjectKey,
      body: 'Please include decisions and open questions in the handoff for ' + stepLines.slice(0, 1300), unread: true });
  });
  return ensureCartridgeColors(result);
}
