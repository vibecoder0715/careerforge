// Layer 1 deterministic Gherkin evaluator (0 LLM tokens). Runs in the browser during play and
// again on the backend inside evaluateAttempt. The backend only grades a play session it opened
// (single use, duration and event span bounded by the server clock), so a crafted API call cannot
// score without playing. The simulation itself runs in the browser, so a scripted browser that
// plays the shift is out of scope.
// Pure TypeScript shared by src/runtime/aiEvaluator.ts and static/app-ui/src/evaluator.

export type StateValue = string | number | boolean | null;
export type StateMap = Record<string, StateValue>;

export interface SessionEvent {
  ts: number;
  event: string;
  stateKey?: string;
  value?: StateValue;
  detail?: Record<string, unknown>;
}

export interface PredicateLike {
  stateKey: string;
  operator: 'equals' | 'contains' | 'exists' | 'gte' | 'transitioned_to';
  expectedValue: string | number | boolean;
}

export interface TaskLike {
  id: string;
  title: string;
  dependsOn?: string[];
  triggerEvent: string;
  completionPredicate: PredicateLike;
  weight: number;
  gherkin: { given: string; when: string; then: string };
  successNextState?: string;
  failureBranch?: { condition: string; nextState: string };
}

export function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  const h = haystack.toLowerCase();
  const n = needle.toLowerCase();
  let count = 0;
  for (let i = h.indexOf(n); i >= 0; i = h.indexOf(n, i + n.length)) count++;
  return count;
}

// Lowercase letters and digits only, so cosmetic edits (case, punctuation, spacing) compare equal.
const norm = (l: string) => l.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * `baseline` holds the seed content of each vfs:<path> key. For `contains` on a VFS file the
 * expected text must be ADDED by the trainee (more occurrences than the seed), so saving an
 * untouched template that already mentions the word never passes a task.
 */
export function evaluatePredicate(pred: PredicateLike, state: StateMap, log: SessionEvent[], baseline: Record<string, string> = {}): { passed: boolean; actual: StateValue | undefined } {
  const has = Object.prototype.hasOwnProperty.call(state, pred.stateKey);
  const actual = has ? state[pred.stateKey] : undefined;
  const exp = pred.expectedValue;
  switch (pred.operator) {
    case 'exists': {
      if (!has || actual === null || actual === undefined || exp === false) return { passed: false, actual };
      // A seeded VFS file only "exists" as trainee work once its content differs from the seed.
      const seed = baseline[pred.stateKey];
      // Cosmetic edits, truncations, and deleting or splitting seeded lines are not work.
      if (pred.stateKey.startsWith('vfs:') && seed !== undefined) {
        const a = norm(String(actual)), s = norm(seed);
        if (!a || a === s || s.includes(a)) return { passed: false, actual };
        const seedNorm = seed.split(/\r?\n/).map(norm).filter(Boolean);
        const actualLines = String(actual).split(/\r?\n/).map(norm).filter(Boolean);
        if (!actualLines.length || actualLines.every((line) => seedNorm.some((sn) => sn.includes(line)))) {
          return { passed: false, actual };
        }
        return { passed: true, actual };
      }
      return { passed: true, actual };
    }
    case 'equals': {
      if (!has) return { passed: false, actual };
      if (typeof exp === 'number') return { passed: Number(actual) === exp, actual };
      if (typeof exp === 'boolean') return { passed: actual === exp || String(actual) === String(exp), actual };
      return { passed: String(actual).trim().toLowerCase() === String(exp).trim().toLowerCase(), actual };
    }
    case 'contains': {
      if (!has) return { passed: false, actual };
      const now = countOccurrences(String(actual ?? ''), String(exp));
      const seedText = pred.stateKey.startsWith('vfs:') ? baseline[pred.stateKey] : undefined;
      const seed = seedText !== undefined ? countOccurrences(seedText, String(exp)) : 0;
      if (now > seed) return { passed: true, actual };
      // Rewording a seeded line ("- Risks:" -> "- Risks: cap 15%") keeps the count equal; count it
      // when the value appears on a line the trainee changed or added.
      if (seedText === undefined) return { passed: false, actual };
      // A cosmetic edit to a seeded line, or deleting/splitting part of one (a contiguous
      // substring of a seed line), never counts as work.
      const seedNorm = seedText.split(/\r?\n/).map(norm).filter(Boolean);
      const seedLines = new Set(seedNorm);
      const isSeeded = (l: string) => {
        const n = norm(l);
        return !n || seedLines.has(n) || seedNorm.some((s) => s.includes(n));
      };
      const changed = String(actual ?? '').split(/\r?\n/).filter((l) => !isSeeded(l)).join('\n');
      if (countOccurrences(changed, String(exp)) > 0) return { passed: true, actual };
      // A trainee can answer a seeded Markdown heading without retyping the heading.
      let section = false;
      for (const line of String(actual ?? '').split(/\r?\n/)) {
        if (/^\s*#{1,6}\s/.test(line)) {
          section = seedLines.has(norm(line)) && countOccurrences(line, String(exp)) > 0;
        } else if (section && !isSeeded(line)) return { passed: true, actual };
      }
      return { passed: false, actual };
    }
    case 'gte':
      return { passed: has && Number.isFinite(Number(actual)) && Number(actual) >= Number(exp), actual };
    case 'transitioned_to':
      return {
        passed: log.some((e) => e.stateKey === pred.stateKey && String(e.value).toLowerCase() === String(exp).toLowerCase()),
        actual,
      };
    default:
      return { passed: false, actual };
  }
}

export interface TaskResult {
  id: string;
  title: string;
  weight: number;
  passed: boolean;
  predicatePassed: boolean;
  triggerObserved: boolean;
  dependenciesMet: boolean;
  actual: StateValue | undefined;
  expected: string | number | boolean;
  stateKey: string;
  evidence: string;
}

export interface Layer1Result {
  passedTasks: string[];
  failedTasks: string[];
  deterministicScore: number;
  osActionsCount: number;
  vfsDiffSummary: Array<{ path: string; chars: number }>;
  perTask: TaskResult[];
  hasAnyActivity: boolean;
}

/** Tasks are evaluated in dependency order; a task only counts when all of its dependencies passed. */
/** Seed content per vfs:<path> key, used as the `contains` baseline. */
export function vfsBaseline(files: Array<{ path: string; content: string }> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of files ?? []) out[`vfs:${f.path}`] = f.content;
  return out;
}

export function runLayer1(tasks: TaskLike[], state: StateMap, log: SessionEvent[], baseline: Record<string, string> = {}): Layer1Result {
  const seenEvents = new Set(log.map((e) => e.event));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const done = new Map<string, TaskResult>();
  const visiting = new Set<string>();

  const evalTask = (t: TaskLike): TaskResult => {
    const cached = done.get(t.id);
    if (cached) return cached;
    visiting.add(t.id);
    const deps = (t.dependsOn ?? []).map((d) => byId.get(d)).filter((d): d is TaskLike => !!d && !visiting.has(d.id));
    const dependenciesMet = deps.every((d) => evalTask(d).passed) && (t.dependsOn ?? []).every((d) => byId.has(d));
    const { passed: predicatePassed, actual } = evaluatePredicate(t.completionPredicate, state, log, baseline);
    const turn = /^inob:(.+)\.turns$/.exec(t.completionPredicate.stateKey);
    const triggerObserved = turn
      ? log.some(e => e.event === 'inob:dialogue_turn' && e.detail?.npcId === turn[1])
      : t.triggerEvent === 'sim:started' || seenEvents.has(t.triggerEvent);
    const passed = predicatePassed && triggerObserved && dependenciesMet;
    const evidence = passed
      ? `${t.completionPredicate.stateKey} ${t.completionPredicate.operator} ${JSON.stringify(t.completionPredicate.expectedValue)}`
      : !triggerObserved
        ? `Waiting for ${t.triggerEvent}`
        : !dependenciesMet
          ? `Blocked by ${(t.dependsOn ?? []).join(', ')}`
          : `${t.completionPredicate.stateKey} is ${actual === undefined ? 'not set yet' : JSON.stringify(String(actual).slice(0, 60))}`;
    const res: TaskResult = {
      id: t.id, title: t.title, weight: t.weight, passed, predicatePassed, triggerObserved, dependenciesMet,
      actual, expected: t.completionPredicate.expectedValue, stateKey: t.completionPredicate.stateKey, evidence,
    };
    visiting.delete(t.id);
    done.set(t.id, res);
    return res;
  };

  const perTask = tasks.map(evalTask);
  const totalWeight = tasks.reduce((s, t) => s + (Number(t.weight) || 0), 0) || 1;
  const earned = perTask.filter((r) => r.passed).reduce((s, r) => s + r.weight, 0);
  const actions = log.filter((e) => e.event !== 'sim:started' && !e.event.startsWith('phone:alert_shown') && !e.event.startsWith('inob:mood_shift'));
  const vfsDiffSummary = Object.entries(state)
    .filter(([k]) => k.startsWith('vfs:'))
    .map(([k, v]) => ({ path: k.slice(4), chars: String(v ?? '').length }));
  return {
    passedTasks: perTask.filter((r) => r.passed).map((r) => r.id),
    failedTasks: perTask.filter((r) => !r.passed).map((r) => r.id),
    deterministicScore: Math.round((earned / totalWeight) * 100),
    osActionsCount: actions.length,
    vfsDiffSummary,
    perTask,
    hasAnyActivity: actions.length > 0,
  };
}

/** Anti-inflation ceiling (ported from CareerSim computeActivityMetrics): no evidence, no score. */
export function activityCap(l1: Layer1Result, dialogueTurns: number, transcriptWords: number): number {
  if (!l1.hasAnyActivity && dialogueTurns === 0 && transcriptWords < 3) return 0;
  let cap = 15;
  cap += Math.min(25, dialogueTurns * 6);
  cap += Math.round(l1.deterministicScore * 0.45);
  cap += Math.min(10, l1.osActionsCount * 2);
  if (transcriptWords >= 8) cap += 10;
  if (transcriptWords >= 40) cap += 8;
  // Completed tasks are strong evidence on their own: a full Layer 1 run must be able to pass.
  if (l1.deterministicScore > 0) cap = Math.max(cap, 40 + Math.round(l1.deterministicScore * 0.5));
  return Math.min(100, cap);
}
