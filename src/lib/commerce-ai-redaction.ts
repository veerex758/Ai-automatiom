const TOKEN_PATTERNS: RegExp[] = [
  /\bsk_(?:live|test)_[A-Za-z0-9_-]{12,}\b/gi,
  /\bwhsec_[A-Za-z0-9_-]{12,}\b/gi,
  /\bFLW(?:SECK|PUBK|WHSEC)(?:_(?:TEST|PROD))?[-_][A-Za-z0-9_-]{8,}\b/gi,
  /\b(?:ghp|github_pat)_[A-Za-z0-9_]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}={0,2}/gi
];

const ASSIGNMENT_PATTERN = /\b(api[_ -]?key|secret(?:[_ -]?key)?|access[_ -]?token|refresh[_ -]?token|password|client[_ -]?secret|authorization)\s*[:=]\s*(?:"[^"]*"|'[^']*'|Bearer\s+[A-Za-z0-9._~+/-]{16,}={0,2}|[^\s,;]+)/gi;

export function redactCommerceAiSensitiveText(value: string): string {
  let redacted = value.replace(ASSIGNMENT_PATTERN, (_match, label: string) => label + '=[REDACTED]');
  for (const pattern of TOKEN_PATTERNS) {
    redacted = redacted.replace(pattern, '[REDACTED CREDENTIAL]');
  }
  return redacted;
}

export function redactCommerceAiValues<T>(value: T): T {
  if (typeof value === 'string') return redactCommerceAiSensitiveText(value) as T;
  if (Array.isArray(value)) return value.map((entry) => redactCommerceAiValues(entry)) as T;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .map(([key, entry]) => [key, redactCommerceAiValues(entry)] as const);
    return Object.fromEntries(entries) as T;
  }
  return value;
}
