// Gate 3: post-synthesis Zero-PII rescan. Loads the private alias table pii-map:{draftId} from
// encrypted KVS and reports the exact JSON dot-paths of any original sensitive string that leaked
// back into a cartridge, plus regex checks for raw emails, IP hosts, NRIC/FIN, phones and secrets.
// Findings never include the leaked value itself, only a masked preview.

import { findSecrets } from '../shared/secretPatterns';
import { store } from '../storage/store';
import type { PiiMap } from './piiScrubber';

export interface PiiLeak {
  path: string;
  type: string;
  maskedPreview: string;
}

const EMAIL_RE = /\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g;
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
// Same rule as the scrubber: the '::' form needs a digit and 6+ chars ("Note::" is not a host).
const IPV6_RE = /(?<![\w:])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?![\w:])|(?<![\w:])(?=[0-9a-f:]*\d)(?=[0-9a-f:]{6,})(?:[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5})?(?![\w:])/gi;
const NRIC_RE = /\b[STFGM]\d{7}[A-Z]\b/g;
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
const IC_RE = /\b\d{6}-\d{2}-\d{4}\b/g;
const CARD_RE = /\b(?:\d{4}[ -]){3}\d{4}\b/g;
const MRN_RE = /\bMRN[:#\s-]*\d{4,}\b/gi;
// Only unambiguous phone shapes: the scrubber's general PHONE_RE also matches ranges like 8000-8080.
const NATIONAL_PHONE_RE = /(?<![\w.])0\d{1,4}[ \t-]\d{6,8}(?!\w|\.\d)/g;
const E164_RE = /(?<![\w.+])\+\d{8,15}(?!\d|\.\d)/g;

function walk(value: unknown, path: string, visit: (s: string, path: string) => void): void {
  if (typeof value === 'string') visit(value, path || '(root)');
  else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}[${i}]`, visit));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) walk(v, path ? `${path}.${k}` : k, visit);
  }
}

const mask = (s: string) => (s.length <= 2 ? '**' : `${s[0]}${'*'.repeat(Math.min(6, s.length - 2))}${s[s.length - 1]}`);

/** Pure scan against a given PII map (used by tests and the preview path). */
export function scanForPii(cartridgeJson: string, piiMap: PiiMap | undefined): PiiLeak[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(cartridgeJson);
  } catch {
    parsed = cartridgeJson;
  }
  const leaks: PiiLeak[] = [];
  const originals = new Map<string, string>();
  for (const [alias, value] of Object.entries(piiMap?.aliases ?? {})) if (value.length >= 3) originals.set(value, alias);
  for (const [value, alias] of piiMap?.variants ?? []) if (value.length >= 4) originals.set(value, alias);
  const anyCase = new Set(piiMap?.anyCase ?? []);
  const entries = [...originals.entries()].map(([value, alias]) => ({ value, lower: value.toLowerCase(), type: alias.slice(1, alias.indexOf('_')) }));

  walk(parsed, '', (text, path) => {
    const lower = text.toLowerCase();
    for (const e of entries) {
      const idx = lower.indexOf(e.lower);
      if (idx < 0) continue;
      // Proper-noun variants must match as whole words to avoid substrings like "Acme" in "acmeretail".
      // Same boundaries as the scrubber: '_' and punctuation count, so Northwind_Renewal_Q4 is caught.
      if (e.type === 'PERSON' || e.type === 'CLIENT' || e.type === 'PATIENT') {
        // Same case rule as the scrubber: multi-word forms of 6+ chars and blocklist terms match in any
        // case; other forms stay case-sensitive (common nouns).
        const re = new RegExp(`(?<![\\p{L}\\p{N}])${e.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, (e.value.includes(' ') && e.value.length >= 6) || anyCase.has(e.value) ? 'iu' : 'u');
        if (!re.test(text)) continue;
      }
      leaks.push({ path, type: e.type, maskedPreview: mask(e.value) });
    }
    EMAIL_RE.lastIndex = 0;
    for (const m of text.match(EMAIL_RE) ?? []) leaks.push({ path, type: 'EMAIL', maskedPreview: mask(m) });
    IPV4_RE.lastIndex = 0;
    for (const m of text.match(IPV4_RE) ?? []) if (m.split('.').every((o) => Number(o) <= 255)) leaks.push({ path, type: 'HOST', maskedPreview: `${m.split('.')[0]}.x.x.x` });
    IPV6_RE.lastIndex = 0;
    for (const m of text.match(IPV6_RE) ?? []) leaks.push({ path, type: 'HOST', maskedPreview: `${m.split(':')[0]}:x:x` });
    for (const re of [NRIC_RE, SSN_RE, IC_RE, CARD_RE]) for (const m of text.match(re) ?? []) leaks.push({ path, type: 'ID', maskedPreview: mask(m) });
    for (const m of text.match(MRN_RE) ?? []) leaks.push({ path, type: 'MRN', maskedPreview: mask(m) });
    for (const re of [NATIONAL_PHONE_RE, E164_RE]) for (const m of text.match(re) ?? []) leaks.push({ path, type: 'PHONE', maskedPreview: mask(m) });
    for (const s of findSecrets(text)) leaks.push({ path, type: 'SECRET', maskedPreview: `${s.name} (${s.length} chars)` });
  });
  const seen = new Set<string>();
  return leaks.filter((l) => {
    const k = `${l.path}|${l.type}|${l.maskedPreview}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export async function rescanForPii(cartridgeJsonString: string, draftId: string | undefined): Promise<PiiLeak[]> {
  const map = draftId ? await store().getSecret<PiiMap>(`pii-map:${draftId}`) : undefined;
  return scanForPii(cartridgeJsonString, map);
}
