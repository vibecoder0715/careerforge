// 2-Layer End-of-Job AI Evaluator.
//   Layer 1: deterministic Gherkin evidence, recomputed server-side from the session event log
//            (0 tokens; zero activity = 0/100).
//   Layer 2: ONE LLM rubric call via evaluatorConfig.secretRef on compact, PII-scrubbed evidence
//            (<= ~1,500 tokens), clamped by the anti-inflation activity cap. STRICT vs
//            SUPPORTIVE_PERMISSIVE changes tone and effort credit. Deterministic fallback without a key.

import type { SimulationCartridge } from '../types/cartridge';
import { activityCap, runLayer1, vfsBaseline, type SessionEvent, type StateMap } from '../shared/evaluation';
import { clampSentences, simplifySpokenText } from '../shared/inobCore';
import { generateWithFailover, parseJsonReply } from '../llm/gemini';
import { AliasEngine, type PiiMap } from '../privacy/piiScrubber';
import { newId, store } from '../storage/store';
import type { Scorecard } from '../jira/debriefPoster';

export interface AttemptInput {
  cartridge: SimulationCartridge;
  stateMap: StateMap;
  eventLog: SessionEvent[];
  transcript?: string;
  dialogue?: Array<{ speaker: string; text: string }>;
  durationSec?: number;
  ownerAccountId?: string;
  draftId?: string;
}

const STOP = new Set(['the', 'and', 'with', 'that', 'this', 'from', 'into', 'their', 'there', 'while', 'without', 'clear', 'clean', 'accurately', 'explicitly', 'correctly', 'trainee', 'mode', 'permissive', 'coach', 'praise', 'offer', 'rather', 'than', 'strict']);
const words = (s: string) => (s.toLowerCase().match(/[a-z0-9%$\-]{4,}/g) ?? []).filter((w) => !STOP.has(w));
/** Exact competency name: keeps parentheses content, so "Communication (Written)" and "(Verbal)" differ. */
const exactKey = (s: unknown) => String(s ?? '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, '');
/** Loose competency name for matching: "CRM & Docs (Hygiene)" and "crm and docs" compare equal. */
const compKey = (s: unknown) =>
  String(s ?? '').toLowerCase().replace(/&/g, ' and ').replace(/\([^)]*\)/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
/** LLM score as a number: accepts 90 or "90%"; null/''/non-numeric give null (Number(null) would be 0). */
function parseScore(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function sanitizeEvidence(input: AttemptInput, engine: AliasEngine) {
  const vfs = Object.entries(input.stateMap)
    .filter(([k]) => k.startsWith('vfs:'))
    .slice(0, 6)
    .map(([k, v]) => `${k.slice(4)}: ${engine.scrub(String(v ?? '')).slice(0, 500)}`);
  const transcript = engine.scrub(String(input.transcript ?? '')).slice(0, 2400);
  const dialogue = (input.dialogue ?? []).slice(-12).map((d) => `${d.speaker === 'trainee' ? 'Trainee' : 'NPC'}: ${engine.scrub(String(d.text ?? '')).slice(0, 220)}`);
  // Email replies the trainee wrote (the OS logs the body on mail:replied).
  const replies = (Array.isArray(input.eventLog) ? input.eventLog : [])
    .filter((e) => e?.event === 'mail:replied' && typeof (e.detail as { body?: unknown } | undefined)?.body === 'string')
    .slice(-3)
    .map((e) => `${String(e.stateKey ?? '').replace(/^mail:replied:/, '')}: ${engine.scrub(String((e.detail as { body: string }).body)).slice(0, 400)}`);
  return { vfs, transcript, dialogue, replies };
}

export async function evaluateAttempt(input: AttemptInput): Promise<Scorecard> {
  const c = input.cartridge;
  const cfg = c.evaluatorConfig;
  const supportive = cfg.gradingMode === 'SUPPORTIVE_PERMISSIVE';
  const log = (Array.isArray(input.eventLog) ? input.eventLog : []).slice(-500);
  const l1 = runLayer1(c.tasks, input.stateMap ?? {}, log, vfsBaseline(c.osProfile.vfsFiles));
  const engine = new AliasEngine();
  if (input.draftId) engine.seedFromPiiMap(await store().getSecret<PiiMap>(`pii-map:${input.draftId}`).catch(() => undefined));
  engine.reserveFrom(JSON.stringify(c));
  const evidence = sanitizeEvidence(input, engine);
  const traineeTurns = (input.dialogue ?? []).filter((d) => d.speaker === 'trainee' && String(d.text ?? '').trim()).length;
  const transcriptWords = evidence.transcript.split(/\s+/).filter(Boolean).length;
  const cap = activityCap(l1, traineeTurns, transcriptWords);
  const attemptId = newId('attempt');
  const base = {
    attemptId,
    cartridgeId: c.id,
    cartridgeTitle: c.title,
    gradingMode: cfg.gradingMode,
    passingScore: cfg.passingScore,
    layer1: { deterministicScore: l1.deterministicScore, passedTasks: l1.passedTasks, failedTasks: l1.failedTasks, perTask: l1.perTask.map((t) => ({ id: t.id, title: t.title, passed: t.passed, weight: t.weight, evidence: t.evidence })) },
    createdAt: Date.now(),
    ...(input.ownerAccountId ? { ownerAccountId: input.ownerAccountId } : {}),
  };

  if (cap === 0) {
    const card: Scorecard = {
      ...base,
      overallScore: 0,
      verdict: 'NEEDS_PRACTICE',
      competencies: cfg.competencies.map((k) => ({ name: k.name, weight: k.weight, score: 0, rationale: 'No evidence recorded in this session.' })),
      strengths: ['You opened the simulation and saw the workplace.'],
      coaching: ['Open the workstation and read the first email.', 'Move one ticket on the board after you finish its work.', 'Talk to your colleague and save your notes.'],
      debrief: 'We did not see any work yet, so there is nothing to score. Try one full shift and the scorecard will show your real strengths.',
      layer2Source: 'deterministic_fallback',
    };
    await store().set(`attempt:${attemptId}`, card);
    return card;
  }

  const evidenceText = [
    `Layer 1 (${l1.deterministicScore}/100): ${l1.perTask.map((t) => `${t.passed ? 'PASS' : 'MISS'} ${t.title}`).join('; ')}`,
    evidence.vfs.length ? `Saved files:\n${evidence.vfs.join('\n')}` : 'Saved files: none',
    evidence.replies.length ? `Email replies:\n${evidence.replies.join('\n')}` : 'Email replies: none',
    evidence.transcript ? `Presentation transcript: ${evidence.transcript}` : 'Presentation transcript: none',
    evidence.dialogue.length ? `Conversation:\n${evidence.dialogue.join('\n')}` : 'Conversation: none',
  ].join('\n\n').slice(0, 6000);

  const tone = supportive
    ? 'You are a warm, encouraging coach (SUPPORTIVE_PERMISSIVE). Credit effort, empathy and any reasonable fix. Phrase coaching as friendly practical suggestions, never harsh deductions.'
    : 'You are a strict, fair assessor (STRICT). Only credit what the evidence shows. Policy, safety and accuracy errors cost points.';
  const rubric = cfg.competencies.map((k) => `- ${k.name} (weight ${k.weight}): ${k.rubricCriteria}`).join('\n');
  const prompt = `${tone}\nScore the trainee's shift in "${c.title}". Use ONLY the evidence. Keep typed aliases like [PERSON_1] as written.\nCompetencies:\n${rubric}\n\nEvidence:\n${evidenceText}\n\nReturn ONLY JSON: {"competencies":[{"name":string,"score":0-100,"rationale":string}],"strengths":[3 short strings],"coaching":[3 short strings],"debrief":"2-3 sentences"}`;

  type LlmCompetency = { name?: unknown; score?: unknown; rationale?: unknown };
  let llm: { competencies?: unknown; strengths?: string[]; coaching?: string[]; debrief?: string } | null = null;
  const res = await generateWithFailover({ secretRef: cfg.secretRef, fallbackSecretRefs: cfg.fallbackSecretRefs, purpose: 'eval', prompt, json: true, maxOutputTokens: 3000, thinkingLevel: 'low', temperature: 0.2, timeoutMs: 12000, budgetMs: 16000 });
  if (res.ok) llm = parseJsonReply(res.text);
  const rawComps: unknown = llm?.competencies;
  const llmComps: LlmCompetency[] = Array.isArray(rawComps) ? rawComps.filter((x): x is LlmCompetency => !!x && typeof x === 'object') : [];
  // Each LLM entry is used by at most one competency. Pass 1: exact name (parentheses kept).
  // Pass 2: loose name (parentheses dropped), only for unmatched competencies and unused entries.
  const used = new Set<LlmCompetency>();
  const byName: Array<LlmCompetency | undefined> = cfg.competencies.map(() => undefined);
  for (const key of [exactKey, compKey]) {
    cfg.competencies.forEach((k, i) => {
      const want = key(k.name);
      if (byName[i] || !want) return;
      const hit = llmComps.find((x) => !used.has(x) && key(x.name) === want);
      if (hit) {
        byName[i] = hit;
        used.add(hit);
      }
    });
  }
  // Same length as the rubric: a still-unmatched competency falls back to its position, unless
  // another competency already claimed that entry by name.
  const positional = llmComps.length === cfg.competencies.length;
  let mapped = 0;

  const evidenceWords = new Set(words([evidence.vfs.join(' '), evidence.replies.join(' '), evidence.transcript, evidence.dialogue.join(' ')].join(' ')));
  const competencies = cfg.competencies.map((k, i) => {
    const fromLlm = byName[i] ?? (positional && !used.has(llmComps[i]!) ? llmComps[i] : undefined);
    const llmScore = fromLlm ? parseScore(fromLlm.score) : null;
    let score: number;
    let rationale: string;
    if (fromLlm && llmScore !== null) {
      mapped++;
      score = Math.round(llmScore);
      rationale = String(fromLlm.rationale ?? '');
    } else {
      const crit = words(k.rubricCriteria);
      const hits = crit.filter((w) => evidenceWords.has(w)).length;
      const ratio = crit.length ? hits / crit.length : 0;
      score = Math.round(20 + 45 * ratio + 0.35 * l1.deterministicScore);
      rationale = hits ? `Evidence mentions ${crit.filter((w) => evidenceWords.has(w)).slice(0, 3).join(', ')}.` : 'Little direct evidence for this competency yet.';
    }
    if (supportive) score = Math.max(score, Math.min(cap, 45));
    score = Math.max(0, Math.min(cap, score));
    return { name: k.name, weight: k.weight, score, rationale: clampSentences(simplifySpokenText(engine.scrub(rationale)), 2) || 'Scored from the session evidence.' };
  });
  // Only claim an LLM score when at least one competency actually used one.
  const layer2Source: Scorecard['layer2Source'] = mapped > 0 ? 'llm' : 'deterministic_fallback';
  const model = mapped > 0 && res.ok ? res.model : undefined;
  const weighted = Math.round(competencies.reduce((s, k) => s + k.score * k.weight, 0) / 100);
  const overallScore = Math.round(0.5 * l1.deterministicScore + 0.5 * weighted);
  const passedTitles = l1.perTask.filter((t) => t.passed).map((t) => t.title);
  const missed = l1.perTask.filter((t) => !t.passed).map((t) => t.title);
  const pick = (arr: unknown, fallback: string[]) => {
    const list = Array.isArray(arr) ? arr.map((x) => clampSentences(simplifySpokenText(engine.scrub(String(x ?? ''))), 2)).filter(Boolean) : [];
    return (list.length ? list : fallback).slice(0, 3);
  };
  const card: Scorecard = {
    ...base,
    overallScore,
    verdict: overallScore >= cfg.passingScore ? 'PASS' : 'NEEDS_PRACTICE',
    competencies,
    strengths: pick(llm?.strengths, passedTitles.length ? passedTitles.slice(0, 3).map((t) => `You completed: ${t}.`) : ['You started working through the shift.']),
    coaching: pick(
      llm?.coaching,
      missed.length
        ? missed.slice(0, 3).map((t) => (supportive ? `Next time, give "${t}" a try. You are close.` : `Complete "${t}" and check its acceptance criteria.`))
        : ['Explain your reasoning out loud in the pitch.', 'Write one more risk in your notes.', 'Ask your colleague one clarifying question.'],
    ),
    debrief: clampSentences(
      simplifySpokenText(engine.scrub(String(llm?.debrief ?? ''))) ||
        (supportive
          ? `You finished ${passedTitles.length} of ${l1.perTask.length} tasks and showed real effort. Keep the warm tone and try the remaining steps next time.`
          : `You completed ${passedTitles.length} of ${l1.perTask.length} tasks for ${l1.deterministicScore}/100 on deterministic evidence. Focus next on: ${missed.slice(0, 2).join('; ') || 'tightening your explanations'}.`),
      3,
    ),
    layer2Source,
    model,
  };
  await store().set(`attempt:${attemptId}`, card);
  return card;
}
