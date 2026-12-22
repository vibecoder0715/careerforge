// Raw secret patterns shared by the PII scrubber, Gate 2 (hard secret-leak reject), the PII
// rescanner and every log/error redaction path. Covers Google's newer `AQ.` auth keys as well as
// legacy `AIza` keys, OpenAI/Anthropic `sk-` keys, Bearer tokens, JWTs, AWS, GitHub and Slack tokens.

export interface SecretPattern {
  name: string;
  re: RegExp;
}

export const SECRET_PATTERNS: SecretPattern[] = [
  { name: 'google_auth_key', re: /\bAQ\.[A-Za-z0-9_\-]{20,}/g },
  { name: 'google_api_key', re: /\bAIza[0-9A-Za-z\-_]{20,}/g },
  { name: 'openai_style_key', re: /\bsk-(?:proj-|ant-|live-|test-)?[0-9A-Za-z\-_]{16,}/g },
  { name: 'bearer_token', re: /\bBearer\s+[A-Za-z0-9\-._~+/]{8,}=*/g },
  { name: 'jwt', re: /\beyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}/g },
  { name: 'aws_access_key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'github_token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g },
  { name: 'slack_token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'atlassian_api_token', re: /\bATATT3x[A-Za-z0-9_\-=]{20,}/g },
  { name: 'tripo_api_key', re: /\btsk_[A-Za-z0-9_\-]{20,}/g },
  { name: 'meshy_api_key', re: /\bmsy_[A-Za-z0-9_\-]{20,}/g },
  { name: 'elevenlabs_key', re: /\bsk_[A-Za-z0-9]{40,}/g },
  { name: 'credential_uri', re: /\b(?:https?|HTTPS?|postgres(?:ql)?|POSTGRES(?:QL)?|mysql|MYSQL|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|ftps?|sftp):\/\/[^/\s:@]*:[^/\s@]{3,}@[^\s<>"')\]]+/g },
  { name: 'private_key_block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
];

export function findSecrets(text: string): Array<{ name: string; index: number; length: number }> {
  const hits: Array<{ name: string; index: number; length: number }> = [];
  for (const { name, re } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) hits.push({ name, index: m.index, length: m[0].length });
  }
  return hits;
}

export function containsSecret(text: string): boolean {
  return findSecrets(text).length > 0;
}

/** Replace every raw secret with a fixed marker. Used on any text that might reach logs or errors. */
export function redactSecrets(text: string, extraValues: string[] = []): string {
  let out = String(text ?? '');
  for (const v of extraValues) {
    if (v && v.length >= 8) out = out.split(v).join('[REDACTED_SECRET]');
  }
  for (const { re } of SECRET_PATTERNS) out = out.replace(re, '[REDACTED_SECRET]');
  return out;
}
