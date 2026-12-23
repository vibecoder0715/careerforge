// Layer 1 deterministic Gherkin runner for the live HUD (0 LLM tokens). It evaluates every
// cartridge.tasks[] completionPredicate against the vfsStore stateMap + sessionEventLog, using the
// same shared evaluator the backend re-runs inside evaluateAttempt.
import { useMemo } from 'react';
import { runLayer1, vfsBaseline, type Layer1Result, type TaskResult } from '@shared/evaluation';
import type { GherkinTask, SimulationCartridge } from '../types';
import { useSim, type SimStore } from '../os/vfsStore';

export type { Layer1Result, TaskResult };

export function evaluateNow(cartridge: SimulationCartridge, store: SimStore): Layer1Result {
  const s = store.getState();
  return runLayer1(cartridge.tasks, s.stateMap, s.eventLog, vfsBaseline(cartridge.osProfile.vfsFiles));
}

/** Live Layer 1 progress. Selectors return direct state fields so useSyncExternalStore stays stable. */
export function useTaskProgress(store: SimStore, cartridge: SimulationCartridge): Layer1Result {
  const stateMap = useSim(store, (s) => s.stateMap);
  const eventLog = useSim(store, (s) => s.eventLog);
  const baseline = useMemo(() => vfsBaseline(cartridge.osProfile.vfsFiles), [cartridge]);
  return useMemo(() => runLayer1(cartridge.tasks, stateMap, eventLog, baseline), [cartridge, stateMap, eventLog, baseline]);
}

/** The task the trainee should work on now: first unpassed task whose dependencies are met. */
export function currentTask(cartridge: SimulationCartridge, l1: Layer1Result): GherkinTask | undefined {
  const byId = new Map(l1.perTask.map((r) => [r.id, r]));
  return cartridge.tasks.find((t) => !byId.get(t.id)?.passed && (t.dependsOn ?? []).every((d) => byId.get(d)?.passed)) ?? cartridge.tasks.find((t) => !byId.get(t.id)?.passed);
}

const APP_HINT: Array<[RegExp, string]> = [
  [/^mail:/, 'Open Mail on the workstation (F) and reply or send.'],
  [/^vfs:/, 'Open the file in Docs or Sheets on the workstation and press Save.'],
  [/^mini_jira:/, 'Open Board on the workstation and move the ticket.'],
  [/^terminal:/, 'Open Terminal on the workstation and run the command.'],
  [/^presenter:/, 'Walk to the screen or open Presenter, then deliver the pitch.'],
  [/^phone:/, 'Open Phone and acknowledge the alert.'],
  [/^inob:/, 'Walk up to the colleague and press T to talk.'],
];

/** Plain-language hint for the HUD, built only from the task's predicate (no answer leakage). */
export function hintFor(task: GherkinTask): string {
  const key = task.completionPredicate.stateKey;
  if (key.startsWith('vfs:')) return 'Save changes to ' + key.slice(4);
  if (key.startsWith('mini_jira:')) return key.slice(10).replace(/\.status$/, '') + ' → ' + task.completionPredicate.expectedValue;
  if (key.endsWith('.turns')) return 'Complete ' + task.completionPredicate.expectedValue + ' conversation turn(s).';
  return APP_HINT.find(([re]) => re.test(key))?.[1] ?? 'Use the workstation tools to complete this step.';
}
