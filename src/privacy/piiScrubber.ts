// HARD PRE-AI PRIVACY GATE. Every Jira, Teamwork Graph, SOP or trainee string passes through this
// module before any LLM or MCP client sees it. Entities become deterministic typed aliases
// ([EMAIL_1], [PERSON_1], [CLIENT_A], [HOST_1], [AMOUNT_1], [SECRET_1] ...), never [REDACTED], so the
// model keeps the relational logic of the workflow. The reversible alias table stays in Forge KVS
// (encrypted secret storage) under pii-map:{draftId} and is never returned over MCP.

import { SECRET_PATTERNS } from '../shared/secretPatterns';
import { newId, store } from '../storage/store';

export type AliasType = 'EMAIL' | 'PERSON' | 'CLIENT' | 'SECRET' | 'HOST' | 'DOMAIN' | 'AMOUNT' | 'PHONE' | 'ID' | 'PATIENT' | 'MRN';

export interface RawUser { displayName?: string; emailAddress?: string; accountId?: string; accountType?: string }
export interface RawComment { author?: RawUser; body: unknown; created?: string }
export interface RawIssueLink { type: string; direction: 'inward' | 'outward'; key: string }
export interface RawIssue {
  id?: string;
  key: string;
  summary: string;
  description?: unknown;
  acceptanceCriteria?: unknown;
  issueType?: string;
  status?: string;
  priority?: string;
  parentKey?: string;
  subtaskKeys?: string[];
  labels?: string[];
  assignee?: RawUser | null;
  reporter?: RawUser | null;
  links?: RawIssueLink[];
  comments?: RawComment[];
}
export interface TeamworkGraphRelation { fromKey: string; kind: string; toKey?: string; toSummary?: string; toStatus?: string }
export interface RawContextInput {
  source: 'jira' | 'demo';
  projectKey: string;
  projectName?: string;
  projectLead?: RawUser | null;
  issues: RawIssue[];
  supplementalText?: string;
  customBlocklist?: string[];
  teamworkGraph?: { status: string; relations: TeamworkGraphRelation[]; note?: string };
  /** Full raw API payload (Jira JSON + ADF + comments) used only to measure raw token cost. */
  rawPayloadForTelemetry?: unknown;
}

export interface WorkflowStep {
  id: string;
  issueKey: string;
  summary: string;
  type?: string;
  status?: string;
  priority?: string;
  gherkinAC: string[];
  dependsOn: string[];
}
export interface WorkflowIR {
  sourceProjectKey: string;
  extractedRoleHint: string;
  suggestedDomain: string;
  steps: WorkflowStep[];
  stakeholders: string[];
  artifactsMentioned: string[];
  supplementalNotes: string[];
  teamworkGraph: { status: string; linkedItems: number };
}
export interface ScrubTelemetry {
  rawTokens: number;
  compiledIrTokens: number;
  savingsPct: number;
  entitiesAliased: number;
  aliasBreakdown: Record<string, number>;
}
export interface ScrubResult {
  draftId: string;
  workflowIR: WorkflowIR;
  telemetry: ScrubTelemetry;
  aliasPreviewDiff: Array<{ type: string; alias: string; maskedPreview: string }>;
}
export interface PiiMap {
  aliases: Record<string, string>;
  /** Every surface form (full names, first names, org short names) that maps to an alias. */
  variants: Array<[string, string]>;
  /** Blocklist terms that must be matched in any case (absent in maps written before this field). */
  anyCase?: string[];
}
export interface ScrubCore {
  result: ScrubResult;
  piiMap: PiiMap;
  rawPlainText: string;
  scrubbedPlainText: string;
}

export const estimateTokens = (chars: number) => Math.ceil(chars / 4);

// ── Alias engine ─────────────────────────────────────────────────────────────────────────────────
const ALIAS_TOKEN_RE = /\[(?:EMAIL|PERSON|CLIENT|SECRET|HOST|DOMAIN|AMOUNT|PHONE|ID|PATIENT|MRN)_[A-Z0-9]+\]/g;
const NAME_STOPWORDS = new Set([
  'Will', 'May', 'June', 'July', 'August', 'April', 'Mark', 'Grant', 'Bill', 'Rose', 'Hope', 'Faith', 'Joy', 'Art', 'Sky', 'Summer',
  'The', 'This', 'That', 'Team', 'Sales', 'Done', 'Review', 'Given', 'When', 'Then', 'And', 'But', 'Lead', 'Manager', 'Director',
  'Customer', 'Client', 'Intern', 'Admin', 'Support', 'Finance', 'Product', 'Engineering', 'Hello', 'Thanks', 'Dear', 'Team',
  // Greeting objects ("Hi All", "Hello Everyone", "Best Regards") are never names.
  'All', 'Everyone', 'Everybody', 'Folks', 'There', 'Regards', 'Guys',
]);
const SENTENCE_STARTERS = new Set(['Please', 'Call', 'Email', 'Ask', 'Send', 'Our', 'Their', 'Your', 'For', 'With', 'From', 'At', 'To', 'If', 'Per', 'New', 'Update', 'Confirm', 'Review', 'Prepare', 'Present', 'Pitch', 'Meet', 'Contact', 'Note', 'Hi', 'Hello', 'Dear']);
const ORG_SUFFIX = String.raw`(?:Inc\.?|LLC|Ltd\.?|Limited|Group|Corp\.?|Corporation|Holdings|Bank|Partners|GmbH|PLC|Pte\.?\s?Ltd\.?|Sdn\.?\s?Bhd\.?|Technologies|Industries|Logistics|Labs|Systems|Retail|Hospital|Clinic|Foods|Bakery|Cafe|Insurance|Pharma|Capital)`;
const ORG_RE = new RegExp(String.raw`\b((?:[A-Z][A-Za-z0-9&'\-]+\s+){0,3}[A-Z][A-Za-z0-9&'\-]+)\s+(${ORG_SUFFIX})(?![A-Za-z])`, 'g');

const EMAIL_RE = /\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g;
const URL_RE = /\bhttps?:\/\/[^\s<>"')\]]+/gi;
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
// IPv6 only when unambiguous ('::' or 8 groups), so clock times like 10:30:00 are untouched.
// The '::' form also needs a digit and 6+ chars, so words like "Note::" or "cafe::" are untouched.
const IPV6_RE = /(?<![\w:])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?![\w:])|(?<![\w:])(?=[0-9a-f:]*\d)(?=[0-9a-f:]{6,})(?:[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5})?(?![\w:])/gi;
const HOSTNAME_RE = /\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|net|org|io|internal|local|corp|lan|cloud|dev|ai|co|my|sg|uk|us|biz|intra)\b/gi;
const TECH_TOKEN_ALLOWLIST = new Set(['asp.net', 'vb.net', 'socket.io', 'draw.io', 'paint.net', 'ethers.io']);
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
const IC_RE = /\b\d{6}-\d{2}-\d{4}\b/g;
const CARD_RE = /\b(?:\d{4}[ -]){3}\d{4}\b/g;
const EMP_ID_RE = /\b(?:EMP|EID|STAFF|EMPID|NRIC)[-_ #:]?\d{3,}\b/gi;
// Singapore NRIC/FIN: letter + 7 digits + checksum letter (S8812345D).
const NRIC_RE = /\b[STFGM]\d{7}[A-Z]\b/g;
const MRN_RE = /\bMRN[:#\s-]*\d{4,}\b/gi;
// Unicode proper-noun word: supports accented names (Chloé Martin, José García, Renée Müller)
// as well as apostrophe (O'Connor), Mc/Mac (McDonald), and hyphenated (Jean-Luc) names.
const CAP_WORD = String.raw`(?:\p{Lu}['\u2019]\p{Lu}\p{Ll}+|(?:Mc|Mac)\p{Lu}\p{Ll}+|\p{Lu}\p{Ll}+(?:-\p{Lu}\p{Ll}+)?)`;
// An explicit label is required, so "Fix Patient Portal Login" is not read as a patient name. A dash
// counts only after a space, so the compound "Patient-Portal Login" is not a label either.
// Spaces/tabs only: the name never spans a line break, so "Patient: Maria Lopez\nGiven ..." keeps the Given line.
const PATIENT_RE = new RegExp(String.raw`\b[Pp]atient(?:[ \t]+name)?(?:[ \t]*:|[ \t]+-)[ \t]*(${CAP_WORD}(?:[ \t]+${CAP_WORD}){1,2})`, 'gu');
// Separators are spaces, tabs or dashes only: a phone never spans a line break, so numbers on
// adjacent lines cannot merge into one alias and swallow a Gherkin line.
const PHONE_RE = /(?<![\w.])(?:\+\d{1,3}[ \t-]?)?(?:\(?\d{1,4}\)?[ \t-])?\d{3,4}[ \t-]\d{3,4}(?:[ \t-]\d{2,4})?(?!\w)(?!\.\d)/g;
// National trunk-prefix format with a 6-8 digit subscriber block (012-3456789, 07700 900123),
// which PHONE_RE's 3-4 digit groups cannot match.
const NATIONAL_PHONE_RE = /(?<![\w.])0\d{1,4}[ \t-]\d{6,8}(?!\w|\.\d)/g;
const E164_RE = /(?<![\w.+])\+\d{8,15}(?!\d|\.\d)|(?<![\w.])\d{3}\.\d{3}\.\d{4}(?![\d.])/g;
const YEAR_RANGE_RE = /^(?:19|20)\d{2}[\s-](?:19|20)\d{2}$/;
const isTimeOrPortRange = (m: string): boolean => {
  const parts = /^(\d{4})-(\d{4})$/.exec(m.trim());
  if (!parts) return false;
  const a = Number(parts[1]), b = Number(parts[2]);
  const aTime = Math.floor(a / 100) <= 23 && a % 100 <= 59;
  const bTime = Math.floor(b / 100) <= 23 && b % 100 <= 59;
  if (aTime && bTime && a < b) return true; // 24h shift/window (0900-1700, 0830-1730)
  if (a >= 1024 && b >= a && b - a <= 100 && a % 100 === 0) return true; // port range (8000-8080, 3000-3010)
  return false;
};
const ALL_SECRETS_RE = new RegExp(SECRET_PATTERNS.map((p) => `(?:${p.re.source})`).join('|'), 'g');
const NAME_BEFORE_EMAIL_RE = new RegExp(String.raw`\b(${CAP_WORD}(?:[ \t]+${CAP_WORD}){1,2})[ \t]*[(<][ \t]*(?:\[EMAIL_\d+\]|[A-Za-z0-9._%+\-]+@)`, 'gu');
// Same explicit-label rule as PATIENT_RE: "Customer-Facing Portal" is a compound noun, not a name,
// and spaces/tabs only so names never capture across a line break.
const LABELLED_NAME_RE = new RegExp(
  String.raw`\b(?:Buyer|Contact|Owner|Customer|Client|Champion|Sponsor|Candidate|Mentor|Attendee|Requester|Approver)(?:[ \t]*:|[ \t]+-)[ \t]*(${CAP_WORD}(?:[ \t]+${CAP_WORD}){1,2})`,
  'gu',
);
// The number may not run into letters or more digits ("$5kg", "USD3x"). CAD and RM double as
// "computer-aided design" and "room", so they count only with thousands separators or decimals.
const AMOUNT_NUM = String.raw`\d+(?:,\d{3})*(?:\.\d+)?`;
const AMOUNT_SCALE = String.raw`(?:\s?(?:k|K|m|M|million|bn|billion)\b)?`;
const AMOUNT_END = String.raw`(?![A-Za-z\d]|[.,]\d)`;
const AMOUNT_RE = new RegExp(
  String.raw`(?:[$€£¥]|\b(?:USD|EUR|GBP|SGD|MYR|AUD))\s?${AMOUNT_NUM}${AMOUNT_SCALE}${AMOUNT_END}` +
    String.raw`|\b(?:CAD|RM)\s?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+\.\d+)${AMOUNT_SCALE}${AMOUNT_END}` +
    String.raw`|\b${AMOUNT_NUM}\s?(?:USD|EUR|GBP|SGD|MYR|AUD|dollars)\b`,
  'g',
);
const MENTION_RE = new RegExp(String.raw`@(${CAP_WORD}(?:[ \t]${CAP_WORD})?)`, 'gu');
const HONORIFIC_RE = new RegExp(String.raw`\b(?:Mr|Mrs|Ms|Dr|Prof)\.?[ \t]+(${CAP_WORD}(?:[ \t]+${CAP_WORD})?)`, 'gu');
const GREETING_RE = new RegExp(String.raw`\b(?:Hi|Hello|Hey|Dear|Thanks|Thank you|Cheers|Regards|Best),?[ \t]+(${CAP_WORD}(?:[ \t]+${CAP_WORD})?)\b`, 'gu');
// A greeting addressed to a shift or group ("Hello Night Shift", "Hi Ops Desk") is not a name.
const GREETING_COMMON_WORDS = new Set(['Night', 'Shift', 'Day', 'Morning', 'Evening', 'Team', 'Crew', 'Desk', 'Floor', 'Squad', 'Support', 'Ops', 'Sales', 'Folks', 'All', 'Everyone']);
const ROLE_CUE_RE = new RegExp(String.raw`\b(${CAP_WORD}[ \t]+${CAP_WORD})[ \t]*\((?:[A-Z][A-Za-z ]{2,30})\)`, 'gu');
const ESCAPE = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function clientLetter(n: number): string {
  let s = '';
  let x = n;
  do {
    s = String.fromCharCode(65 + (x % 26)) + s;
    x = Math.floor(x / 26) - 1;
  } while (x >= 0);
  return s;
}

const PRIVATE_HOST_RE = /(^|\.)(internal|local|corp|lan|intra|localhost)$|^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/i;
const PUBLIC_WHITELIST = new Set(['atlassian.net', 'atlassian.com', 'canva.com', 'www.canva.com', 'docs.google.com', 'view.officeapps.live.com']);
// Subdomains of atlassian.com / canva.com are vendor pages; *.atlassian.net is a customer's own site.
const isPublicHost = (host: string) => PUBLIC_WHITELIST.has(host) || ['atlassian.com', 'canva.com'].some((w) => host.endsWith('.' + w));

export class AliasEngine {
  private byKey = new Map<string, string>();
  private counters: Record<string, number> = {};
  readonly aliases: Record<string, string> = {};
  readonly variants = new Map<string, string>();
  readonly roles = new Map<string, Set<string>>();
  /** Customer blocklist terms: matched in any case even when they are a single word. */
  private anyCase = new Set<string>();

  /** Seed aliases/variants from a stored pii-map so play-time scrubbing reuses exact cartridge aliases. */
  seedFromPiiMap(map: PiiMap | undefined): void {
    if (!map) return;
    for (const [alias, original] of Object.entries(map.aliases ?? {})) {
      this.reserve(alias);
      const clean = original.trim();
      const type = alias.slice(1, alias.indexOf('_'));
      if (clean && type) {
        this.byKey.set(`${type}:${clean.toLowerCase()}`, alias);
        this.aliases[alias] = clean;
        this.variants.set(clean, alias);
      }
    }
    for (const [form, alias] of map.variants ?? []) {
      this.reserve(alias);
      if (form && alias && !this.variants.has(form)) this.variants.set(form, alias);
    }
    for (const term of map.anyCase ?? []) if (term) this.anyCase.add(term);
  }

  alias(type: AliasType, original: string): string {
    const clean = original.trim();
    const key = `${type}:${clean.toLowerCase()}`;
    const existing = this.byKey.get(key) ?? (type === 'PERSON' || type === 'CLIENT' ? this.variants.get(clean) : undefined);
    if (existing) return existing;
    const n = (this.counters[type] = (this.counters[type] ?? 0) + 1);
    const alias = type === 'CLIENT' ? `[CLIENT_${clientLetter(n - 1)}]` : `[${type}_${n}]`;
    this.byKey.set(key, alias);
    this.aliases[alias] = clean;
    this.variants.set(clean, alias);
    return alias;
  }

  registerPerson(name: string | undefined | null, role?: string, withParts = true): string | null {
    const clean = (name ?? '').replace(/\s+/g, ' ').trim();
    if (!clean || clean.length < 3 || /^\[/.test(clean)) return null;
    const alias = this.alias('PERSON', clean);
    if (withParts) for (const part of clean.split(' ')) {
      if (part.length >= 3 && /^(?:\p{Lu}['\u2019]\p{Lu}\p{Ll}+|(?:Mc|Mac)\p{Lu}\p{Ll}+|\p{Lu}[\p{Ll}'\-]+)$/u.test(part) && !NAME_STOPWORDS.has(part) && !this.variants.has(part)) this.variants.set(part, alias);
    }
    if (role) {
      const set = this.roles.get(alias) ?? new Set<string>();
      set.add(role);
      this.roles.set(alias, set);
    }
    return alias;
  }

  registerOrg(name: string, anyCase = false): string | null {
    const clean = name.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length < 3) return null;
    const alias = this.alias('CLIENT', clean);
    if (anyCase) this.anyCase.add(clean);
    const words = clean.split(' ');
    // Short forms ("Acme Retail", "Acme") refer to the same client.
    for (let i = words.length - 1; i >= 1; i--) {
      const short = words.slice(0, i).join(' ');
      if (short.length >= 4 && !NAME_STOPWORDS.has(short) && !this.variants.has(short)) {
        this.variants.set(short, alias);
      }
    }
    return alias;
  }

  /** Seed people/orgs found by contextual patterns before replacement. */
  discover(text: string): void {
    for (const re of [MENTION_RE, HONORIFIC_RE, GREETING_RE, ROLE_CUE_RE, NAME_BEFORE_EMAIL_RE, LABELLED_NAME_RE]) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        const cand = m[1]!.trim();
        const first = cand.split(' ')[0]!;
        if (re === GREETING_RE && cand.split(/\s+/).every((w) => GREETING_COMMON_WORDS.has(w))) continue;
        // A sign-off like "Best Practices" is a weak cue: alias the phrase, never its single words.
        if (!NAME_STOPWORDS.has(first)) this.registerPerson(cand, undefined, re !== GREETING_RE);
      }
    }
    ORG_RE.lastIndex = 0;
    let o: RegExpExecArray | null;
    while ((o = ORG_RE.exec(text))) {
      // Drop sentence-start words ("Given Acme Retail Group" -> "Acme Retail Group").
      const words = o[1]!.split(/\s+/);
      while (words.length && (NAME_STOPWORDS.has(words[0]!) || SENTENCE_STARTERS.has(words[0]!))) words.shift();
      if (!words.length) continue;
      this.registerOrg(`${words.join(' ')} ${o[2]}`.trim());
    }
    PATIENT_RE.lastIndex = 0;
    let p: RegExpExecArray | null;
    while ((p = PATIENT_RE.exec(text))) {
      const name = p[1]!.replace(/\s+/g, ' ').trim();
      const alias = this.alias('PATIENT', name);
      for (const part of name.split(' ')) if (part.length >= 3 && !NAME_STOPWORDS.has(part) && !this.variants.has(part)) this.variants.set(part, alias);
    }
  }

  /** Reserve alias tokens already present in raw input, before any entity is registered. */
  reserveFrom(text: string): void {
    for (const token of String(text ?? '').match(ALIAS_TOKEN_RE) ?? []) this.reserve(token);
  }

  /** Keep new aliases from reusing a number/letter that already appears in the text. */
  private reserve(token: string): void {
    const m = /^\[([A-Z]+)_([A-Z0-9]+)\]$/.exec(token);
    if (!m) return;
    const type = m[1]!;
    const n = type === 'CLIENT' ? [...m[2]!].reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) : Number(m[2]);
    // Ignore absurd tokens like [EMAIL_99999999999] so they cannot push counters past safe integers.
    if (Number.isSafeInteger(n) && n < 100000 && n > (this.counters[type] ?? 0)) this.counters[type] = n;
  }

  private replaceRe(text: string, re: RegExp, type: AliasType, accept: (m: string) => boolean = () => true): string {
    re.lastIndex = 0;
    return text.replace(re, (m) => (accept(m) ? this.alias(type, m) : m));
  }

  scrub(input: string): string {
    if (!input) return '';
    const kept: string[] = [];
    let s = input.replace(ALIAS_TOKEN_RE, (m) => `\u0001${kept.push(m) - 1}\u0002`);
    for (const token of kept) this.reserve(token);
    // Single combined pass so secret aliases are numbered in order of appearance.
    s = this.replaceRe(s, ALL_SECRETS_RE, 'SECRET');
    s = this.replaceRe(s, EMAIL_RE, 'EMAIL');
    URL_RE.lastIndex = 0;
    s = s.replace(URL_RE, (url) => {
      const trail = /[.,;:]+$/.exec(url)?.[0] ?? '';
      const cleanUrl = trail ? url.slice(0, -trail.length) : url;
      let host = '';
      try {
        host = new URL(cleanUrl).hostname.toLowerCase();
      } catch {
        return url;
      }
      if (isPublicHost(host)) return url;
      return this.alias(PRIVATE_HOST_RE.test(host) ? 'HOST' : 'DOMAIN', cleanUrl) + trail;
    });
    s = this.replaceRe(s, IPV4_RE, 'HOST', (m) => m.split('.').every((o) => Number(o) <= 255));
    s = this.replaceRe(s, IPV6_RE, 'HOST');
    HOSTNAME_RE.lastIndex = 0;
    s = s.replace(HOSTNAME_RE, (h) => {
      const lower = h.toLowerCase();
      if (isPublicHost(lower) || TECH_TOKEN_ALLOWLIST.has(lower)) return h;
      return this.alias(PRIVATE_HOST_RE.test(lower) ? 'HOST' : 'DOMAIN', lower);
    });
    s = this.replaceRe(s, MRN_RE, 'MRN');
    s = this.replaceRe(s, IC_RE, 'ID');
    s = this.replaceRe(s, SSN_RE, 'ID');
    s = this.replaceRe(s, CARD_RE, 'ID');
    s = this.replaceRe(s, NRIC_RE, 'ID');
    s = this.replaceRe(s, EMP_ID_RE, 'ID');
    s = this.replaceRe(s, AMOUNT_RE, 'AMOUNT');
    s = this.replaceRe(s, E164_RE, 'PHONE');
    s = this.replaceRe(s, NATIONAL_PHONE_RE, 'PHONE');
    s = this.replaceRe(s, PHONE_RE, 'PHONE', (m) => m.replace(/\D/g, '').length >= 7 && !YEAR_RANGE_RE.test(m.trim()) && !isTimeOrPortRange(m));
    this.discover(s);
    s = this.replaceVariants(s);
    return s.replace(/\u0001(\d+)\u0002/g, (_m, i) => kept[Number(i)] ?? '');
  }

  private replaceVariants(s: string): string {
    if (!this.variants.size) return s;
    const forms = [...this.variants.keys()].filter((f) => f.length >= 3).sort((a, b) => b.length - a.length);
    if (!forms.length) return s;
    // Underscore counts as a boundary so identifiers like Northwind_Renewal_Q4 are aliased too.
    const re = new RegExp(`(?<![\\p{L}\\p{N}\\[])(${forms.map(ESCAPE).join('|')})(?![\\p{L}\\p{N}\\]])`, 'gu');
    // Names and org forms are matched case-sensitively (proper nouns) to avoid eating common words;
    // multi-word forms of 6+ chars and blocklist terms are also matched in any case ("sarah chen", "NORTHWIND").
    // Same rule as the Gate 3 rescanner (piiRescanner.scanForPii), so scrubbed output never fails Gate 3.
    let out = s.replace(re, (m) => this.variants.get(m) ?? m);
    const multi = forms.filter((f) => this.anyCase.has(f) || (f.includes(' ') && f.length >= 6));
    if (multi.length) {
      const lower = new Map(multi.map((f) => [f.toLowerCase(), this.variants.get(f)!]));
      const ci = new RegExp(`(?<![\\p{L}\\p{N}\\[])(${multi.map(ESCAPE).join('|')})(?![\\p{L}\\p{N}\\]])`, 'giu');
      out = out.replace(ci, (m) => lower.get(m.toLowerCase()) ?? m);
    }
    return out;
  }

  piiMap(): PiiMap {
    return { aliases: { ...this.aliases }, variants: [...this.variants.entries()], anyCase: [...this.anyCase] };
  }

  breakdown(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const alias of Object.keys(this.aliases)) {
      const type = alias.slice(1, alias.indexOf('_'));
      out[type] = (out[type] ?? 0) + 1;
    }
    return out;
  }
}

// ── ADF / HTML noise stripping ───────────────────────────────────────────────────────────────────
interface AdfNode { type?: string; text?: string; content?: AdfNode[]; attrs?: Record<string, unknown> }
export function adfToText(node: unknown, engine?: AliasEngine): string {
  if (node == null) return '';
  if (typeof node === 'string') return stripMarkup(node);
  const n = node as AdfNode;
  if (Array.isArray(node)) return (node as unknown[]).map((c) => adfToText(c, engine)).join('');
  switch (n.type) {
    case 'text':
      return n.text ?? '';
    case 'mention': {
      const t = String(n.attrs?.text ?? '').replace(/^@/, '');
      if (engine && t) engine.registerPerson(t, 'Mentioned');
      return t ? `@${t}` : '';
    }
    case 'hardBreak':
      return '\n';
    case 'inlineCard':
    case 'blockCard':
      return String(n.attrs?.url ?? '');
    case 'emoji':
      return '';
    case 'listItem':
      return '- ' + (n.content ?? []).map((c) => adfToText(c, engine)).join('').trim() + '\n';
    case 'taskItem':
    case 'decisionItem':
    case 'paragraph':
    case 'heading':
    case 'codeBlock':
    case 'blockquote':
    case 'panel':
      return (n.content ?? []).map((c) => adfToText(c, engine)).join('') + '\n';
    default:
      return (n.content ?? []).map((c) => adfToText(c, engine)).join('');
  }
}
export function stripMarkup(s: string): string {
  return String(s ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\{code(:[^}]*)?\}|\{noformat\}|\{panel[^}]*\}/g, '')
    .replace(/^h[1-6]\.\s*/gm, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n');
}

const GHERKIN_RE = /^\s*(?:[-*\u2022]\s*)?(?:\*\*)?(Given|When|Then|And|But)(?:\*\*)?\b[:\s]+(.+)$/i;
export function parseGherkin(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = GHERKIN_RE.exec(line);
    if (m) out.push(`${m[1]!.charAt(0).toUpperCase()}${m[1]!.slice(1).toLowerCase()} ${m[2]!.trim()}`.slice(0, 220));
  }
  return out.slice(0, 8);
}

const ARTIFACT_RE = /\b[\w\-]+\.(?:csv|xlsx|xls|md|txt|json|pptx|ppt|pdf|docx|doc|log|sh|py|sql|yaml|yml)\b/gi;
const DECK_RE = /\b(?:Canva(?: deck)?|Google Slides|PowerPoint|PPTX deck)\b/gi;

const DOMAIN_KEYWORDS: Array<[string, string, RegExp]> = [
  ['occ-01-medical', 'Clinician', /\b(patient|clinic|diagnos|prescri|allerg|soap|ehr|lab result)\w*/gi],
  ['occ-02-biz-sales-hr', 'Sales / HR / Marketing associate', /\b(sales|pitch|crm|lead|prospect|discount|renewal|campaign|candidate|hiring|recruit|marketing|deal|quota)\w*/gi],
  ['occ-03-it-cyber-ml-net', 'IT / Security engineer', /\b(incident|firewall|siem|soc|outage|deploy|server|latency|vulnerab|network|router|model drift|kubernetes)\w*/gi],
  ['occ-04-acc-finance', 'Finance / Accounting analyst', /\b(ledger|invoice|reconcil|audit|variance|journal|accounts payable|month-end|budget)\w*/gi],
  ['occ-05-mech-elec-eng', 'Engineer', /\b(pcb|voltage|tolerance|bom|cad|schematic|oscilloscope|firmware)\w*/gi],
  ['occ-06-research-lab', 'Research scientist', /\b(assay|pcr|reagent|lims|specimen|fume hood|centrifuge)\w*/gi],
  ['occ-07-mfg-logistics', 'Manufacturing / Logistics coordinator', /\b(warehouse|dispatch|shipment|batch|tensile|dock|inventory|pallet|qa hold)\w*/gi],
  ['occ-08-service-humanities', 'Frontline service associate', /\b(customer service|counter|retail|cashier|barista|complaint|counsel|empathy|store)\w*/gi],
  ['occ-09-nursing', 'Nurse', /\b(nurse|ward|vitals|medication|mar\b|sbar|bedside)\w*/gi],
  ['occ-10-management', 'Project / Operations manager', /\b(roadmap|stakeholder|budget cap|board|okr|portfolio|risk register|launch plan)\w*/gi],
  ['occ-11-fde', 'Forward deployed engineer', /\b(integration|webhook|api schema|customer pilot|prototype|forward deployed|payload)\w*/gi],
];

function guessDomain(text: string, labels: string[]): { domain: string; role: string } {
  const roleLabel = labels.find((l) => /^role[:_-]/i.test(l));
  let best: [string, string, number] = ['custom', 'Custom role', 0];
  for (const [domain, role, re] of DOMAIN_KEYWORDS) {
    const hits = (text.match(re) ?? []).length;
    if (hits > best[2]) best = [domain, role, hits];
  }
  const role = roleLabel ? roleLabel.replace(/^role[:_-]/i, '').replace(/[-_]/g, ' ') : best[1];
  return { domain: best[2] >= 2 ? best[0] : 'custom', role };
}

function maskPreview(type: string, value: string): string {
  const v = value.trim();
  const star = (w: string) => (w.length <= 1 ? '*' : w[0] + '*'.repeat(Math.min(6, w.length - 1)));
  switch (type) {
    case 'EMAIL': {
      const [local = '', domain = ''] = v.split('@');
      const parts = domain.split('.');
      return `${star(local)}@${star(parts[0] ?? '')}.${parts.slice(1).join('.') || '*'}`;
    }
    case 'SECRET':
      return `\u2022\u2022\u2022\u2022 (${v.length} chars, ${v.slice(0, 2).replace(/[A-Za-z0-9]/g, '*')}\u2026)`;
    case 'HOST':
    case 'DOMAIN':
      return /^\d+\.\d+\.\d+\.\d+$/.test(v) ? `${v.split('.')[0]}.x.x.x` : v.replace(/^https?:\/\//, '').split(/[/.]/).map(star).slice(0, 3).join('.');
    case 'AMOUNT':
      return v.replace(/\d/g, '#');
    case 'PHONE':
    case 'ID':
    case 'MRN':
      return v.replace(/\d(?=(?:\D*\d){2})/g, '*');
    default:
      return v.split(/\s+/).map(star).join(' ');
  }
}

/** Pure deterministic scrub (no storage). Same input always yields the same aliases. */
export function scrubContextCore(raw: RawContextInput, draftId = 'draft_preview'): ScrubCore {
  const engine = new AliasEngine();
  // Old debrief comments can already contain [PERSON_1]; reserve such numbers before registering anyone.
  engine.reserveFrom(JSON.stringify(raw.issues) + '\n' + (raw.supplementalText ?? '') + '\n' + JSON.stringify(raw.teamworkGraph ?? ''));
  for (const term of raw.customBlocklist ?? []) if (term.trim()) engine.registerOrg(term.trim(), true);
  const projectLead = raw.projectLead?.displayName;
  if (projectLead) engine.registerPerson(projectLead, 'Project Lead');
  if (raw.projectLead?.emailAddress) engine.alias('EMAIL', raw.projectLead.emailAddress);
  // 1. Seed known identities from structured Jira user fields first (most reliable signal).
  for (const issue of raw.issues) {
    if (issue.assignee?.displayName && issue.assignee.accountType !== 'app') engine.registerPerson(issue.assignee.displayName, 'Assignee');
    if (issue.reporter?.displayName && issue.reporter.accountType !== 'app') engine.registerPerson(issue.reporter.displayName, 'Reporter');
    for (const u of [issue.assignee, issue.reporter]) if (u?.emailAddress) engine.alias('EMAIL', u.emailAddress);
    for (const c of issue.comments ?? []) {
      if (c.author?.displayName && c.author.accountType !== 'app') engine.registerPerson(c.author.displayName, 'Commenter');
      if (c.author?.emailAddress) engine.alias('EMAIL', c.author.emailAddress);
    }
  }
  // 2. Flatten ADF/HTML to plain text (noise stripping), then discover contextual names/orgs.
  const flat = raw.issues.map((issue) => ({
    issue,
    description: adfToText(issue.description, engine).trim(),
    ac: adfToText(issue.acceptanceCriteria, engine).trim(),
    comments: (issue.comments ?? []).map((c) => ({ author: c.author?.displayName ?? '', text: adfToText(c.body, engine).trim() })),
  }));
  const supplemental = stripMarkup(raw.supplementalText ?? '').trim();
  const twg = raw.teamworkGraph?.relations ?? [];
  const rawPlainText = [
    `Project ${raw.projectKey}${raw.projectName ? ` (${raw.projectName})` : ''}`,
    ...flat.map((f) => [`${f.issue.key}: ${f.issue.summary}`, f.description, f.ac, ...f.comments.map((c) => `${c.author}: ${c.text}`)].filter(Boolean).join('\n')),
    ...twg.map((r) => `${r.fromKey} ${r.kind} ${r.toKey ?? ''} ${r.toSummary ?? ''}`),
    supplemental,
  ].filter(Boolean).join('\n\n');
  // Warm-up pass: registers every entity in order of appearance before individual fields are
  // scrubbed, so a name first seen late in the document can never leak from an earlier field.
  engine.discover(rawPlainText);
  engine.scrub(rawPlainText);

  // 3. Scrub every field and build the compact Workflow IR.
  const keyToStep = new Map<string, string>();
  flat.forEach((f, i) => keyToStep.set(f.issue.key, `s${i + 1}`));
  const twgBlockedBy = new Map<string, string[]>();
  for (const r of twg) {
    if (r.kind === 'BLOCKED_BY' && r.toKey) twgBlockedBy.set(r.fromKey, [...(twgBlockedBy.get(r.fromKey) ?? []), r.toKey]);
  }
  const steps: WorkflowStep[] = flat.map((f, i) => {
    const blockers = new Set<string>();
    for (const l of f.issue.links ?? []) if (/block/i.test(l.type) && l.direction === 'inward') blockers.add(l.key);
    for (const k of twgBlockedBy.get(f.issue.key) ?? []) blockers.add(k);
    const deps = [...blockers].map((k) => keyToStep.get(k)).filter((s): s is string => !!s && s !== `s${i + 1}`);
    const gherkin = parseGherkin(engine.scrub(`${f.ac}\n${f.description}`));
    return {
      id: `s${i + 1}`,
      issueKey: f.issue.key,
      summary: engine.scrub(f.issue.summary).slice(0, 160),
      type: f.issue.issueType,
      status: f.issue.status,
      priority: f.issue.priority,
      gherkinAC: gherkin,
      dependsOn: deps,
    };
  });
  const scrubbedSupplemental = engine.scrub(supplemental);
  const scrubbedComments = flat.map((f) => f.comments.map((c) => engine.scrub(c.text)));
  const scrubbedDescriptions = flat.map((f) => engine.scrub(`${f.description}\n${f.ac}`));
  const scrubbedTwg = twg.map((r) => engine.scrub(`${r.toSummary ?? ''}`));
  const scrubbedPlainText = engine.scrub(rawPlainText);

  const roleMap = new Map<string, Set<string>>();
  for (const [alias, roles] of engine.roles) roleMap.set(alias, new Set(roles));
  const roleCue = /(\[PERSON_\d+\])\s*\((?:\[EMAIL_\d+\],\s*)?([A-Z][A-Za-z ]{2,30})\)/g;
  let rc: RegExpExecArray | null;
  while ((rc = roleCue.exec(scrubbedPlainText))) {
    const set = roleMap.get(rc[1]!) ?? new Set<string>();
    set.add(rc[2]!.trim());
    roleMap.set(rc[1]!, set);
  }
  for (const alias of Object.keys(engine.aliases)) if (alias.startsWith('[PERSON_') && !roleMap.has(alias)) roleMap.set(alias, new Set(['Mentioned']));
  const stakeholders: string[] = [...roleMap.entries()].map(([alias, roles]) => {
    // Job titles first (more useful to the router than Jira field roles).
    const ordered = [...roles].sort((a, b) => Number(/^(Assignee|Reporter|Commenter|Mentioned|Project Lead)$/.test(a)) - Number(/^(Assignee|Reporter|Commenter|Mentioned|Project Lead)$/.test(b)));
    return `${alias} (${ordered.join(', ')})`;
  });
  for (const alias of Object.keys(engine.aliases)) if (alias.startsWith('[CLIENT_')) stakeholders.push(`${alias} (Client)`);

  const artifactText = [scrubbedPlainText, scrubbedSupplemental].join('\n');
  const artifacts = [...new Set([...(artifactText.match(ARTIFACT_RE) ?? []), ...(artifactText.match(DECK_RE) ?? [])])].slice(0, 20);
  const labels = raw.issues.flatMap((i) => i.labels ?? []);
  const { domain, role } = guessDomain([scrubbedPlainText, ...scrubbedDescriptions, ...scrubbedComments.flat(), ...scrubbedTwg].join('\n'), labels);
  const supplementalNotes = scrubbedSupplemental
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 3)
    .slice(0, 12)
    .map((l) => l.slice(0, 200));

  const workflowIR: WorkflowIR = {
    sourceProjectKey: raw.projectKey,
    extractedRoleHint: role,
    suggestedDomain: domain,
    steps,
    stakeholders: stakeholders.slice(0, 12),
    artifactsMentioned: artifacts,
    supplementalNotes,
    teamworkGraph: { status: raw.teamworkGraph?.status ?? 'not_requested', linkedItems: twg.length },
  };
  const rawChars = JSON.stringify(raw.rawPayloadForTelemetry ?? raw).length + (raw.supplementalText?.length ?? 0);
  const rawTokens = estimateTokens(rawChars);
  const compiledIrTokens = estimateTokens(JSON.stringify(workflowIR).length);
  const savingsPct = rawTokens > 0 ? Math.max(0, Math.round((1 - compiledIrTokens / rawTokens) * 100)) : 0;
  const aliasPreviewDiff = Object.entries(engine.aliases).map(([alias, value]) => ({
    type: alias.slice(1, alias.indexOf('_')),
    alias,
    maskedPreview: maskPreview(alias.slice(1, alias.indexOf('_')), value),
  }));
  return {
    result: {
      draftId,
      workflowIR,
      telemetry: { rawTokens, compiledIrTokens, savingsPct, entitiesAliased: aliasPreviewDiff.length, aliasBreakdown: engine.breakdown() },
      aliasPreviewDiff,
    },
    piiMap: engine.piiMap(),
    rawPlainText,
    scrubbedPlainText,
  };
}

/**
 * Spec entry point: scrub, persist pii-map:{draftId} (encrypted KVS secret) + telemetry:{draftId},
 * and return the compact ScrubResult. The alias table is never part of the return value.
 */
export async function scrubContextDeterministically(raw: RawContextInput, opts: { draftId?: string } = {}): Promise<ScrubResult & { scrubbedExcerpt: string; rawExcerptForOwner: string }> {
  const draftId = opts.draftId ?? newId('draft');
  const core = scrubContextCore(raw, draftId);
  await store().setSecret(`pii-map:${draftId}`, core.piiMap);
  await store().set(`telemetry:${draftId}`, { ...core.result.telemetry, at: Date.now() });
  return { ...core.result, scrubbedExcerpt: core.scrubbedPlainText.slice(0, 4000), rawExcerptForOwner: core.rawPlainText.slice(0, 4000) };
}

/** Runtime helper for trainee text, transcripts and generated prompts (fresh alias space). */
export function scrubFreeText(text: string, engine = new AliasEngine()): string {
  return engine.scrub(stripMarkup(String(text ?? '')));
}
