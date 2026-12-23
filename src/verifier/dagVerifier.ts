// Gate 4 — Sharp 4-Point Task DAG Verifier. Works on unvalidated input so it can batch its errors
// together with Gate 1 (schema) errors in one finalize-and-verify response.
//   4a emitter existence · 4b state-key mutability · 4c Kahn topological sort (cycles, orphans, roots)
//   4d debrief reachability + no dead ends + weight sums.

import { TICKET_STATUSES, type VerifierError } from '../types/cartridge';
import { eventForStateKey, initialStateMap, isMutableStateKey, isOsEvent, validTriggerEvents, OS_EMITTED_EVENTS, type ContractView } from '../shared/osContract';
import { evaluatePredicate, vfsBaseline, type PredicateLike } from '../shared/evaluation';

export { OS_EMITTED_EVENTS, isMutableStateKey };

type Loose = Record<string, any>;
const err = (path: string, code: string, fix: string): VerifierError => ({ gate: 'DAG_VERIFIER', path, code, fix });
const asArray = (v: unknown): Loose[] => (Array.isArray(v) ? (v as Loose[]) : []);
const safeText = (v: unknown): string => {
  try {
    return String(v).slice(0, 40);
  } catch {
    return '?';
  }
};

export function verifyTaskDag(cartridge: unknown): VerifierError[] {
  const c = (cartridge ?? {}) as Loose;
  const errors: VerifierError[] = [];
  const view = c as ContractView;
  const tasks = asArray(c.tasks);
  const validEvents = validTriggerEvents(view);
  const enabledApps: string[] = Array.isArray(c.osProfile?.enabledApps) ? c.osProfile.enabledApps : [];
  const npcs = asArray(c.inobCharacters);
  // State at load, for rejecting predicates that hold before the trainee does anything.
  const atLoad = initialStateMap(view);
  const seedFiles = asArray(c.osProfile?.vfsFiles).filter((f) => typeof f?.path === 'string' && typeof f?.content === 'string') as Array<{ path: string; content: string }>;
  const baseline = vfsBaseline(seedFiles);
  const trueAtLoad = (pred: PredicateLike): boolean => {
    try {
      return evaluatePredicate(pred, atLoad, [], baseline).passed;
    } catch {
      return false; // malformed expectedValue: Gate 1 reports it
    }
  };

  if (!tasks.length) {
    errors.push(err('tasks', 'NO_TASKS', 'Add 2-36 Gherkin tasks.'));
    return errors;
  }

  // Check uniqueness across cartridge entity collections so triggers and predicates remain unambiguous.
  const checkUnique = (items: Loose[], pick: (item: Loose) => unknown, basePath: string, field: string, code: string, label: string) => {
    const seen = new Map<string, number>();
    items.forEach((item, idx) => {
      const k = typeof pick(item) === 'string' ? String(pick(item)) : '';
      if (!k) return;
      if (seen.has(k)) errors.push(err(`${basePath}[${idx}].${field}`, code, `${label} '${k}' is already used at ${basePath}[${seen.get(k)}]. Use a unique value.`));
      else seen.set(k, idx);
    });
  };
  checkUnique(npcs, (n) => n?.id, 'inobCharacters', 'id', 'DUPLICATE_NPC_ID', 'Character id');
  checkUnique(asArray(c.osProfile?.vfsFiles), (f) => f?.path, 'osProfile.vfsFiles', 'path', 'DUPLICATE_VFS_PATH', 'VFS path');
  checkUnique(asArray(c.osProfile?.seedEmails), (m) => m?.id, 'osProfile.seedEmails', 'id', 'DUPLICATE_EMAIL_ID', 'Seed email id');
  checkUnique(asArray(c.osProfile?.seedMiniJiraTickets), (t) => t?.key, 'osProfile.seedMiniJiraTickets', 'key', 'DUPLICATE_TICKET_KEY', 'Ticket key');
  checkUnique(asArray(c.osProfile?.phoneAlerts), (a) => a?.id, 'osProfile.phoneAlerts', 'id', 'DUPLICATE_ALERT_ID', 'Phone alert id');

  const readOnlyPaths = new Set(asArray(c.osProfile?.vfsFiles).filter((f) => typeof f?.path === 'string' && f?.editable === false).map((f) => String(f.path)));

  // 4a + 4b per task, plus playability checks (the referenced app must be enabled).
  const ids = new Map<string, number>();
  tasks.forEach((t, i) => {
    const id = String(t?.id ?? '');
    if (id && ids.has(id)) errors.push(err(`tasks[${i}].id`, 'DUPLICATE_TASK_ID', `Task id '${id}' is already used by tasks[${ids.get(id)}]. Use a unique id.`));
    else if (id) ids.set(id, i);

    const ev = String(t?.triggerEvent ?? '');
    const key = String(t?.completionPredicate?.stateKey ?? '');
    if (!validEvents.includes(ev)) {
      const suggested = eventForStateKey(key) ?? 'sim:started';
      errors.push(err(`tasks[${i}].triggerEvent`, 'UNKNOWN_EMITTER', `'${ev}' has no emitter. Use a valid OS/3D event such as '${suggested}'. Valid: ${OS_EMITTED_EVENTS.join(', ')}, phone:alert_shown:<alertId>, inob:mood_shift:<npcId>.`));
    }
    const check = isMutableStateKey(key, view);
    if (!check.ok) errors.push(err(`tasks[${i}].completionPredicate.stateKey`, 'NON_MUTABLE_STATE_KEY', `${check.reason}. Try '${check.suggestion}'.`));
    else {
      const needs: Array<[RegExp, string[], string]> = [
        [/^vfs:/, ['docs', 'sheet', 'explorer', 'terminal'], 'docs'],
        [/^mini_jira:/, ['mini_jira'], 'mini_jira'],
        [/^mail:/, ['mail'], 'mail'],
        [/^presenter:/, ['presenter'], 'presenter'],
        [/^terminal:/, ['terminal'], 'terminal'],
        [/^phone:/, ['phone'], 'phone'],
      ];
      for (const [re, apps, suggest] of needs) {
        if (re.test(key) && !apps.some((a) => enabledApps.includes(a))) {
          errors.push(err(`osProfile.enabledApps`, 'APP_NOT_ENABLED', `Task '${id}' reads ${key} but none of [${apps.join(', ')}] is enabled. Add '${suggest}' to enabledApps.`));
        }
      }
      if (key.startsWith('vfs:') && readOnlyPaths.has(key.slice(4))) {
        errors.push(err(`tasks[${i}].completionPredicate.stateKey`, 'READ_ONLY_VFS_TARGET', `File '${key.slice(4)}' has editable: false, so the trainee cannot save changes to it. Set editable: true or target an editable file.`));
      }
      if (/^presenter:/.test(key) && c.osProfile?.presentationDeck?.enabled !== true) {
        errors.push(err('osProfile.presentationDeck.enabled', 'PRESENTER_DISABLED', `Task '${id}' needs a live pitch. Set presentationDeck.enabled to true and add fallbackSlides.`));
      }
      // Reachability of the expected value: the Mini-Jira board only has its four columns.
      const op = String(t?.completionPredicate?.operator ?? '');
      const expected = t?.completionPredicate?.expectedValue;
      if (/^inob:.+\.turns$/.test(key) && (ev !== 'inob:dialogue_turn' || op !== 'gte' || !Number.isInteger(expected) || Number(expected) < 1))
        errors.push(err('tasks[' + i + ']', 'INVALID_DIALOGUE_GOAL', 'Use inob:dialogue_turn and gte with a positive integer turn count.'));
      const ticket = /^mini_jira:(.+)\.status$/.exec(key);
      const before = errors.length;
      if (ticket && (op === 'equals' || op === 'transitioned_to')) {
        const wanted = String(expected ?? '').trim().toLowerCase();
        const valid = TICKET_STATUSES.find((s) => s.toLowerCase() === wanted);
        const seed = asArray(c.osProfile?.seedMiniJiraTickets).find((x) => String(x?.key) === ticket[1]);
        if (!valid) errors.push(err(`tasks[${i}].completionPredicate.expectedValue`, 'UNREACHABLE_EXPECTED_VALUE', `Mini-Jira tickets can only be ${TICKET_STATUSES.map((s) => `'${s}'`).join(', ')}. Map '${String(expected ?? '').slice(0, 40)}' to one of them.`));
        else if (op === 'equals' && String(seed?.status ?? '').toLowerCase() === wanted) errors.push(err(`tasks[${i}].completionPredicate.expectedValue`, 'TRIVIAL_PREDICATE', `${ticket[1]} already starts in '${valid}', so this task passes before the trainee acts. Expect a different status or use transitioned_to.`));
      }
      // These keys hold a value from the moment the shift starts, so 'exists' is always true.
      if (op === 'exists' && (/^mini_jira:/.test(key) || /^inob:.+\.mood$/.test(key) || key === 'mail:sent_count' || key === 'presenter:completed')) {
        errors.push(err(`tasks[${i}].completionPredicate.operator`, 'TRIVIAL_PREDICATE', `${key} is set when the shift starts, so 'exists' passes before the trainee acts. Use equals, gte or transitioned_to.`));
      }
      // General case (e.g. mood equals its initialMood, mail:sent_count gte 0), skipped when a
      // check above already reported this predicate.
      if (errors.length === before && trueAtLoad({ stateKey: key, operator: op as PredicateLike['operator'], expectedValue: expected })) {
        errors.push(err(`tasks[${i}].completionPredicate`, 'TRIVIAL_PREDICATE', `'${key} ${op} ${safeText(expected)}' is already true when the shift starts, so it passes before the trainee acts. Expect a value only the trainee's work produces (e.g. gte 1, a different status or mood) or use transitioned_to.`));
      }
    }
    if (t?.failureBranch?.nextState === 'escalate_npc' && !npcs.length) {
      errors.push(err(`tasks[${i}].failureBranch.nextState`, 'UNRESOLVED_FAILURE_BRANCH', 'escalate_npc needs at least one inobCharacter. Add one or use retry_hint.'));
    }
  });

  // Phone alerts and NPC triggers must listen to real emitters too.
  asArray(c.osProfile?.phoneAlerts).forEach((a, i) => {
    if (!isOsEvent(String(a?.triggerOnEvent ?? ''))) errors.push(err(`osProfile.phoneAlerts[${i}].triggerOnEvent`, 'UNKNOWN_ALERT_EMITTER', `Use an OS event such as 'sim:started' or 'vfs:file_saved'.`));
  });
  npcs.forEach((n, i) =>
    asArray(n?.stateTriggers).forEach((s, j) => {
      if (!isOsEvent(String(s?.onEvent ?? ''))) errors.push(err(`inobCharacters[${i}].stateTriggers[${j}].onEvent`, 'UNKNOWN_TRIGGER_EMITTER', `Use an OS event such as 'vfs:file_saved' or 'presenter:pitch_completed'.`));
    }),
  );

  // 4c Kahn's topological sort.
  const indeg = new Map<string, number>();
  const out = new Map<string, string[]>();
  tasks.forEach((t) => {
    const id = String(t?.id ?? '');
    if (!id) return;
    indeg.set(id, 0);
    out.set(id, []);
  });
  tasks.forEach((t, i) => {
    const id = String(t?.id ?? '');
    const deps: unknown[] = Array.isArray(t?.dependsOn) ? t.dependsOn : [];
    deps.forEach((d, j) => {
      const dep = String(d);
      if (dep === id) {
        errors.push(err(`tasks[${i}].dependsOn[${j}]`, 'DAG_CYCLE', `Task '${id}' depends on itself. Remove it from dependsOn.`));
        return;
      }
      if (!indeg.has(dep)) {
        errors.push(err(`tasks[${i}].dependsOn[${j}]`, 'ORPHAN_DEPENDENCY', `Task '${dep}' does not exist. Valid ids: ${[...indeg.keys()].join(', ')}.`));
        return;
      }
      indeg.set(id, (indeg.get(id) ?? 0) + 1);
      out.get(dep)!.push(id);
    });
  });
  const roots = [...indeg.entries()].filter(([, d]) => d === 0).map(([k]) => k);
  if (!roots.length) errors.push(err('tasks', 'NO_ROOT_TASK', 'At least one task needs dependsOn: [] so the simulation can start.'));
  const queue = [...roots];
  const order: string[] = [];
  const deg = new Map(indeg);
  while (queue.length) {
    const n = queue.shift()!;
    order.push(n);
    for (const m of out.get(n) ?? []) {
      deg.set(m, (deg.get(m) ?? 0) - 1);
      if (deg.get(m) === 0) queue.push(m);
    }
  }
  if (order.length < indeg.size) {
    const stuck = [...indeg.keys()].filter((k) => !order.includes(k));
    errors.push(err('tasks', 'DAG_CYCLE', `Cycle detected between tasks [${stuck.join(', ')}]. Remove one dependsOn edge so every task can be reached.`));
  }

  // 4d Terminal debrief reachability.
  const pass = tasks.filter((t) => t?.successNextState === 'debrief_pass');
  if (!pass.length) errors.push(err('tasks', 'NO_DEBRIEF_PASS', "Set successNextState to 'debrief_pass' on the final task."));
  tasks.forEach((t, i) => {
    const id = String(t?.id ?? '');
    if (t?.successNextState === 'next_task' && id && !(out.get(id)?.length) && pass.length) {
      errors.push(err(`tasks[${i}].successNextState`, 'DEAD_END_TASK', `Task '${id}' says next_task but no task depends on it. Add it to a later task's dependsOn or set successNextState to 'debrief_pass'.`));
    }
  });

  // Weight sums.
  const taskSum = tasks.reduce((s, t) => s + (Number(t?.weight) || 0), 0);
  // Tolerate float rounding (33.33 x 3); whole numbers are still recommended.
  if (Math.abs(taskSum - 100) > 0.05) errors.push(err('tasks[].weight', 'TASK_WEIGHTS_NOT_100', `Task weights sum to ${Math.round(taskSum * 100) / 100}. Use whole numbers that total exactly 100.`));
  const comps = asArray(c.evaluatorConfig?.competencies);
  const compSum = comps.reduce((s, x) => s + (Number(x?.weight) || 0), 0);
  if (comps.length && Math.abs(compSum - 100) > 0.05) errors.push(err('evaluatorConfig.competencies[].weight', 'COMPETENCY_WEIGHTS_NOT_100', `Competency weights sum to ${Math.round(compSum * 100) / 100}. Use whole numbers that total exactly 100.`));
  return errors;
}
