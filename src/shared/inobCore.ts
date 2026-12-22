// Lean port of @inob/core (_refs/inob/skeleton/packages/inob-core/src) plus CareerSim's plain-speech
// rules (_refs/chill/.../logic/simulationRules.ts). AI <-> 3D character wiring only: no geometry,
// no game rules. Pure TypeScript shared by the Forge backend (npcBridge) and the browser (inobAdapter).

import { INOB_ACTIONS, normalizeInobAction, type InobAction } from './osContract';

// ── ThinkFilter (stream/think-filter.ts) ─────────────────────────────────────────────────────────
const OPEN = '<think>';
const CLOSE = '</think>';
const OPEN_RE = /<think>/i;
const CLOSE_RE = /<\/think>/i;
function partialSuffix(s: string, tag: string): number {
  for (let k = Math.min(tag.length - 1, s.length); k > 0; k--) {
    if (s.slice(s.length - k).toLowerCase() === tag.slice(0, k)) return k;
  }
  return 0;
}
export class ThinkFilter {
  private buf = '';
  private inThink = false;
  push(chunk: string): string {
    this.buf += chunk;
    let out = '';
    for (;;) {
      if (!this.inThink) {
        const m = OPEN_RE.exec(this.buf);
        if (m) {
          out += this.buf.slice(0, m.index);
          this.buf = this.buf.slice(m.index + m[0].length);
          this.inThink = true;
          continue;
        }
        const keep = partialSuffix(this.buf, OPEN);
        out += this.buf.slice(0, this.buf.length - keep);
        this.buf = this.buf.slice(this.buf.length - keep);
        break;
      }
      const m = CLOSE_RE.exec(this.buf);
      if (m) {
        this.buf = this.buf.slice(m.index + m[0].length);
        this.inThink = false;
        continue;
      }
      const keep = partialSuffix(this.buf, CLOSE);
      this.buf = this.buf.slice(this.buf.length - keep);
      break;
    }
    return out;
  }
  end(): string {
    const out = this.inThink ? '' : this.buf;
    this.buf = '';
    this.inThink = false;
    return out;
  }
}
export function stripThink(text: string): string {
  const f = new ThinkFilter();
  return f.push(String(text ?? '')) + f.end();
}

// ── StreamTagParser (stream/tag-parser.ts) ───────────────────────────────────────────────────────
export type StreamItem = { type: 'tag'; key: string; value: string } | { type: 'text'; text: string };
// Only the documented tag names; any other bracketed text ("[note: ...]") stays as words.
const KEY_RE = /^(?:action|face|mood)$/;
const VAL_RE = /^[A-Za-z0-9 _.\-]{1,48}$/;
export const MAX_TAG_CHARS = 64;
export class StreamTagParser {
  private buf = '';
  private out: StreamItem[] = [];
  push(chunk: string): StreamItem[] {
    this.out = [];
    for (const ch of chunk) this.feed(ch);
    return this.out;
  }
  end(): StreamItem[] {
    this.out = [];
    if (this.buf) {
      this.emitText(this.buf);
      this.buf = '';
    }
    return this.out;
  }
  private feed(ch: string): void {
    if (this.buf === '') {
      if (ch === '[') this.buf = '[';
      else this.emitText(ch);
      return;
    }
    if (ch === '[') {
      this.emitText(this.buf);
      this.buf = '[';
      return;
    }
    this.buf += ch;
    if (ch === ']') {
      const parsed = tryParseTag(this.buf);
      if (parsed) this.out.push(parsed);
      else this.emitText(this.buf);
      this.buf = '';
      return;
    }
    if (this.buf.length > MAX_TAG_CHARS) {
      this.emitText(this.buf);
      this.buf = '';
    }
  }
  private emitText(s: string): void {
    const last = this.out[this.out.length - 1];
    if (last && last.type === 'text') last.text += s;
    else this.out.push({ type: 'text', text: s });
  }
}
function tryParseTag(s: string): StreamItem | null {
  const inner = s.slice(1, -1);
  const idx = inner.indexOf(':');
  if (idx < 0) return null;
  const key = inner.slice(0, idx).trim();
  const value = inner.slice(idx + 1).trim();
  if (!KEY_RE.test(key) || !VAL_RE.test(value)) return null;
  return { type: 'tag', key, value };
}
export function parseTags(text: string): StreamItem[] {
  const p = new StreamTagParser();
  const items = [...p.push(text), ...p.end()];
  const out: StreamItem[] = [];
  for (const it of items) {
    const last = out[out.length - 1];
    if (it.type === 'text' && last?.type === 'text') last.text += it.text;
    else out.push(it.type === 'text' ? { type: 'text', text: it.text } : { ...it });
  }
  return out;
}

// ── Sanitizer (text/sanitizer.ts) ────────────────────────────────────────────────────────────────
export interface DisplaySpan { text: string; bold?: boolean; italic?: boolean; br?: boolean }
const TAG_RE = /\[(?:action|face|mood)\s*:\s*[^\]\n]*\]/gi;
const URL_RE = /https?:\/\/\S+/gi;
const WWW_RE = /\bwww\.[a-z0-9-]+\.\S+/gi;
const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D\u20E3]/gu;
const THINK_RE = /<think>[\s\S]*?<\/think>/gi;
const THINK_OPEN_RE = /<think>[\s\S]*$/i;
// Keep typed PII aliases like [PERSON_1] or [CLIENT_A] intact: they are not markup.
const ALIAS_RE = /\[(?:EMAIL|PERSON|CLIENT|SECRET|HOST|DOMAIN|AMOUNT|PHONE|ID|PATIENT|MRN)_[A-Z0-9]+\]/g;

function protectAliases(s: string): { text: string; restore: (t: string) => string } {
  const found: string[] = [];
  const text = s.replace(ALIAS_RE, (m) => `\u0001${found.push(m) - 1}\u0002`);
  return { text, restore: (t) => t.replace(/\u0001(\d+)\u0002/g, (_m, i) => found[Number(i)] ?? '') };
}

export function toSpeech(input: string): string {
  const { text, restore } = protectAliases(String(input ?? ''));
  let s = text;
  for (let i = 0; i < 16; i++) {
    const next = speechPass(s);
    if (next === s) break;
    s = next;
  }
  return restore(s);
}
function speechPass(input: string): string {
  let s = input;
  s = s.replace(/```[\s\S]*?```/g, ' ');
  // Inline code is usually a file or field name the trainee needs to hear ("Open `Leads.csv`").
  s = s.replace(/`([^`]*)`/g, '$1');
  s = s.replace(THINK_RE, ' ').replace(THINK_OPEN_RE, ' ');
  s = s.replace(TAG_RE, ' ');
  s = s.replace(/!?\[([^\]]*)\]\(([^)]*)\)/g, '$1');
  // Only real HTML tags: "effort < 3 and impact > 4" is a sentence, not markup.
  s = s.replace(/<\/?[A-Za-z][^>]*>/g, ' ');
  s = s.replace(URL_RE, (m) => {
    const trail = /([.,;:!?)]+)$/.exec(m)?.[1] ?? '';
    return ` the link${trail} `;
  });
  s = s.replace(WWW_RE, (m) => {
    const trail = /([.,;:!?)]+)$/.exec(m)?.[1] ?? '';
    return ` the link${trail} `;
  });
  s = s.replace(/^[ \t]*#{1,6}[ \t]*/gm, '');
  s = s.replace(/^[ \t]*[-*+][ \t]+(.*)$/gm, (_m, item: string) => (/[.!?]\s*$/.test(item) ? item : item + '.'));
  s = s.replace(EMOJI_RE, ' ');
  s = s.replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'").replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"');
  s = s.replace(/\s*[\u2014\u2013\u2015]\s*/g, ', ').replace(/\u2026/g, '...');
  s = s.replace(/^[\s,]+/, '').replace(/,(\s*,)+/g, ',').replace(/,\s*([.!?])/g, '$1');
  s = s.replace(/[*#[\]`]/g, '');
  return s.replace(/\s+/g, ' ').replace(/\s+([.!?,;:])/g, '$1').trim();
}
export function toDisplaySpans(input: string): DisplaySpan[] {
  const { text, restore } = protectAliases(String(input ?? ''));
  const cleaned = text
    .replace(THINK_RE, '').replace(THINK_OPEN_RE, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(TAG_RE, '')
    .replace(/!?\[([^\]]*)\]\(([^)]*)\)/g, '$1')
    .replace(/<\/?[A-Za-z][^>]*>/g, '')
    .replace(/^[ \t]*#{1,6}[ \t]*/gm, '');
  const spans: DisplaySpan[] = [];
  const lines = restore(cleaned).split(/\r?\n/);
  lines.forEach((line, i) => {
    const re = /\*\*([^*]+)\*\*|\*([^*]+)\*/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      if (m.index > last) spans.push({ text: line.slice(last, m.index) });
      if (m[1] != null) spans.push({ text: m[1], bold: true });
      else if (m[2] != null) spans.push({ text: m[2], italic: true });
      last = re.lastIndex;
    }
    if (last < line.length) spans.push({ text: line.slice(last) });
    if (i < lines.length - 1) spans.push({ text: '', br: true });
  });
  return spans.filter((s) => s.text !== '' || s.br);
}
export function sanitize(text: string): { display: DisplaySpan[]; speech: string } {
  return { display: toDisplaySpans(text), speech: toSpeech(text) };
}

// ── SentenceChunker (text/chunker.ts) ───────────────────────────────────────────────────────────
// 'no' is deliberately absent: "I said no." ends a sentence far more often than "No. 5" continues one.
const ABBR = new Set(['dr', 'mr', 'mrs', 'ms', 'e.g', 'i.e', 'vs', 'st', 'prof', 'eg', 'ie', 'etc', 'a.m', 'p.m', 'u.s', 'inc', 'ltd', 'jr', 'sr', 'approx', 'dept']);
export const MIN_CHUNK_CHARS = 12;
export const MAX_CHUNK_CHARS = 200;
export class SentenceChunker {
  private buf = '';
  push(text: string): string[] {
    this.buf += text;
    return this.drain(false);
  }
  end(): string[] {
    const out = this.drain(true);
    const rest = this.buf.trim();
    this.buf = '';
    if (rest) out.push(rest);
    return out;
  }
  private drain(final: boolean): string[] {
    const out: string[] = [];
    for (;;) {
      const cut = findCut(this.buf, final);
      if (cut < 0) break;
      const chunk = this.buf.slice(0, cut).trim();
      this.buf = this.buf.slice(cut);
      if (chunk) out.push(chunk);
    }
    return out;
  }
}
function findCut(s: string, final: boolean): number {
  const limit = Math.min(s.length, MAX_CHUNK_CHARS);
  for (let i = 0; i < limit; i++) {
    const c = s[i]!;
    if (c === '\n') {
      if (s.slice(0, i).trim().length === 0) continue;
      return i + 1;
    }
    if (c !== '.' && c !== '!' && c !== '?' && c !== '\u2026') continue;
    if (s.slice(0, i + 1).trim().length < MIN_CHUNK_CHARS) continue;
    const next = s[i + 1];
    if (next === undefined && !final) return -1;
    if (next !== undefined && /[.!?\u2026]/.test(next)) continue;
    if (c === '.' && /\d$/.test(s.slice(0, i)) && /\d/.test(next ?? '')) continue;
    if (c === '.') {
      const word = (s.slice(0, i).match(/([A-Za-z.]+)$/)?.[1] ?? '').toLowerCase().replace(/\.$/, '');
      if (ABBR.has(word)) continue;
    }
    if (next !== undefined && !/\s/.test(next)) continue;
    return i + 1;
  }
  if (s.length >= MAX_CHUNK_CHARS) {
    const slice = s.slice(0, MAX_CHUNK_CHARS);
    const sp = Math.max(slice.lastIndexOf(' '), slice.lastIndexOf(','));
    return sp > 0 ? sp + 1 : MAX_CHUNK_CHARS;
  }
  return -1;
}
export function splitSentences(text: string): string[] {
  const c = new SentenceChunker();
  return [...c.push(text), ...c.end()];
}

// ── Plain speech (CareerSim simplifySpokenText, lean subset) ────────────────────────────────────
const PLAIN_SPEECH: ReadonlyArray<[RegExp, string]> = [
  [/\bleveraged\b/gi, 'used'], [/\bleverages\b/gi, 'uses'], [/\bleveraging\b/gi, 'using'], [/\bleverage\b/gi, 'use'],
  [/\butilized\b/gi, 'used'], [/\butilizes\b/gi, 'uses'], [/\butilizing\b/gi, 'using'], [/\butilize\b/gi, 'use'],
  [/\butilization\b/gi, 'use'],
  [/\bsynergy\b/gi, 'teamwork'],
  [/\bfacilitated\b/gi, 'helped with'], [/\bfacilitates\b/gi, 'helps with'], [/\bfacilitating\b/gi, 'helping with'], [/\bfacilitate\b/gi, 'help with'],
  [/\bapproximately\b/gi, 'about'],
  [/\bsubsequently\b/gi, 'then'], [/\bfurthermore\b/gi, 'also'], [/\bmoreover\b/gi, 'plus'],
  [/\badditionally\b/gi, 'also'], [/\bconsequently\b/gi, 'so'], [/\bnevertheless\b/gi, 'still'],
  [/\btherefore\b/gi, 'so'], [/\bregarding\b/gi, 'about'], [/\bcommence\b/gi, 'start'], [/\binitiate\b/gi, 'start'],
  [/\bendeavou?r\b/gi, 'try'],
  [/\bstreamlined\b/gi, 'simplified'], [/\bstreamlines\b/gi, 'simplifies'], [/\bstreamlining\b/gi, 'simplifying'], [/\bstreamline\b/gi, 'simplify'],
  [/\bcircle back\b/gi, 'follow up'],
];
export function simplifySpokenText(text: string): string {
  let out = String(text ?? '')
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
    .replace(/[*`#]+/g, '')
    .replace(/^\s*[-\u2022]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [pattern, simple] of PLAIN_SPEECH) {
    out = out.replace(pattern, (match) =>
      match[0] === match[0]!.toUpperCase() && match[0] !== match[0]!.toLowerCase() ? simple.charAt(0).toUpperCase() + simple.slice(1) : simple,
    );
  }
  return out.replace(/\s+/g, ' ').trim();
}
/** Keeps the first `max` sentences. Decimals ("$3.50") and abbreviations ("Dr.", "p.m.") do not end a sentence. */
export function clampSentences(text: string, max = 3): string {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < s.length && out.length < max; i++) {
    if (!'.!?'.includes(s[i]!)) continue;
    let j = i;
    while (j + 1 < s.length && '.!?'.includes(s[j + 1]!)) j++;
    const dots = j;
    // A closing quote or bracket belongs to the sentence it ends: 'She said "Stop." Then ...'.
    while (j + 1 < s.length && `"')]\u201D\u2019`.includes(s[j + 1]!)) j++;
    const next = s[j + 1];
    if (next !== undefined && next !== ' ') {
      i = j;
      continue;
    }
    // A trailing-off "Hmm... let me check" continues the sentence when a lowercase word follows.
    // Whitespace is collapsed above, so s[j + 2] is the next non-space character.
    if (dots > i && /^\.+$/.test(s.slice(i, dots + 1)) && /\p{Ll}/u.test(s[j + 2] ?? '')) {
      i = j;
      continue;
    }
    if (s[i] === '.' && dots === i) {
      // Only the last few characters can hold an abbreviation; a short window keeps this linear.
      const word = (s.slice(Math.max(start, i - 16), i).match(/([A-Za-z.]+)$/)?.[1] ?? '').toLowerCase().replace(/\.$/, '');
      if (ABBR.has(word)) continue;
    }
    out.push(s.slice(start, j + 1).trim());
    start = j + 1;
    i = j;
  }
  if (out.length < max) {
    const rest = s.slice(start).trim();
    if (rest) out.push(rest);
  }
  return out.join(' ').trim();
}

// ── Action resolution + prompt building (stream/validator.ts, prompt/builder.ts) ─────────────────
export const INOB_FACES = ['neutral', 'supportive', 'urgent', 'skeptical'] as const;
export type InobFace = (typeof INOB_FACES)[number];

export function resolveAction(name: string | undefined, available: readonly string[] = INOB_ACTIONS): InobAction | undefined {
  const n = normalizeInobAction(name);
  return n && available.includes(n) ? n : undefined;
}

export interface Msg { role: 'system' | 'user' | 'assistant'; content: string }
export const SYSTEM_MAX_CHARS = 6000;

export interface PromptInput {
  name: string;
  persona: string;
  history: { user: string; assistant: string }[];
  contextLines?: string[];
  userText: string;
}

/** Closed tag menu + persona + scene facts + trimmed history. Never receives keys. */
export function buildPrompt(input: PromptInput): Msg[] {
  const menu =
    'You may start your reply with tags, then plain sentences.\n' +
    'Valid tags (use ONLY these names, at most one of each):\n' +
    `  [action:<name>] one of: ${INOB_ACTIONS.join(', ')}\n` +
    `  [face:<name>] one of: ${INOB_FACES.join(', ')}\n` +
    'Reply in at most 2 short sentences. Plain spoken words: no markdown, no emoji, no stage directions. Stay in character. ' +
    'Keep placeholders such as [PERSON_1] or [CLIENT_A] exactly as written.';
  let history = input.history.slice(-6);
  const ctx = (input.contextLines ?? []).map((l) => l.trim()).filter(Boolean);
  const build = () =>
    [`You are ${input.name}.`, input.persona.slice(0, 900), menu, ctx.length ? 'Things you know right now:\n' + ctx.map((l) => `- ${l}`).join('\n') : '']
      .filter(Boolean)
      .join('\n\n');
  while (build().length + history.reduce((n, t) => n + t.user.length + t.assistant.length, 0) > SYSTEM_MAX_CHARS && history.length) history = history.slice(1);
  const messages: Msg[] = [{ role: 'system', content: build().slice(0, SYSTEM_MAX_CHARS) }];
  for (const turn of history) {
    messages.push({ role: 'user', content: turn.user });
    messages.push({ role: 'assistant', content: turn.assistant });
  }
  messages.push({ role: 'user', content: input.userText });
  return messages;
}

export interface FinalReply {
  action: InobAction;
  face?: InobFace;
  speech: string;
  display: DisplaySpan[];
  warnings: string[];
}

/** think strip -> tag parse -> validate -> sanitize -> plain speech -> clamp. Never throws. */
export function finalizeReply(llmText: string, maxSentences = 3): FinalReply {
  const warnings: string[] = [];
  try {
    const items = parseTags(stripThink(String(llmText ?? '')));
    let action: InobAction | undefined;
    let face: InobFace | undefined;
    let text = '';
    for (const it of items) {
      if (it.type === 'text') {
        text += it.text;
        continue;
      }
      if (it.key === 'action') {
        const a = resolveAction(it.value);
        if (a) action = a;
        else warnings.push(`invalid action "${it.value}" dropped`);
      } else if (it.key === 'face' || it.key === 'mood') {
        const f = it.value.toLowerCase() as InobFace;
        if ((INOB_FACES as readonly string[]).includes(f)) face = f;
        else warnings.push(`invalid face "${it.value}" dropped`);
      } else warnings.push(`unknown tag "${it.key}" dropped`);
    }
    const s = sanitize(text);
    const speech = clampSentences(simplifySpokenText(s.speech), maxSentences);
    return { action: action ?? 'talk', face, speech, display: toDisplaySpans(speech), warnings };
  } catch (e) {
    return { action: 'idle', speech: '', display: [], warnings: [`finalize failed: ${String(e)}`] };
  }
}

// ── Deterministic scripted fallback (inob ai_failed -> scriptedFallbackTree) ─────────────────────
export interface FallbackCharacter {
  scriptedFallbackTree: Array<{ intentKeyword: string; reply: string }>;
  stateTriggers?: Array<{ onEvent: string; moodShift: string; spokenLine: string }>;
}
/**
 * Trigger spokenLines are not returned here: InobAdapter already speaks each one once when its
 * event fires. `firedEvents` stays in the signature for existing callers.
 */
export function scriptedFallbackReply(npc: FallbackCharacter, userText: string, _firedEvents: string[] = [], turnIndex = 0): string {
  const lower = String(userText ?? '').toLowerCase();
  const tree = npc.scriptedFallbackTree ?? [];
  const hit = tree.find((n) => n.intentKeyword && lower.includes(n.intentKeyword.toLowerCase()));
  if (hit) return hit.reply;
  if (!tree.length) return 'Let us keep going with the task.';
  return tree[turnIndex % tree.length]!.reply;
}
