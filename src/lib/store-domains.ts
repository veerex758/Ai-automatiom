import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';

export type StoreDomainDnsRecord = {
  type: string;
  name: string;
  value: string;
  ttl?: number;
};

export function normalizeStoreDomain(input: string): string | null {
  const trimmed = input.trim().replace(/\.$/, '').toLowerCase();
  if (!trimmed || trimmed.length > 253 || trimmed.includes('://') || /[\s/@:#?]/.test(trimmed)) return null;
  const ascii = domainToASCII(trimmed);
  if (!ascii || ascii.length > 253 || isIP(ascii)) return null;
  if (ascii === 'localhost' || ascii.endsWith('.localhost') || ascii.endsWith('.local')
    || ascii.endsWith('.test') || ascii.endsWith('.invalid') || ascii.endsWith('.vercel.app')) return null;

  const labels = ascii.split('.');
  if (labels.length < 2 || labels.some(label =>
    !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)
  )) return null;
  return ascii;
}

export function parseStoreDomainDnsRecords(value: unknown): StoreDomainDnsRecord[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    if (typeof row.type !== 'string' || typeof row.name !== 'string' || typeof row.value !== 'string') return [];
    if (!/^(A|AAAA|CNAME|TXT|MX|NS|CAA|ALIAS|HTTPS|SRV)$/i.test(row.type) || row.name.length > 253 || row.value.length > 1024) return [];
    return [{ type: row.type.toUpperCase(), name: row.name, value: row.value, ...(typeof row.ttl === 'number' ? { ttl: row.ttl } : {}) }];
  }).slice(0, 20);
}

/**
 * Vercel owns DNS recommendations. Prefer its actual project-specific records
 * and TXT ownership challenge; never invent fallback records when the API
 * does not return them.
 */
export function getStoreDomainDnsRecords(addResponse: unknown, configResponse: unknown): StoreDomainDnsRecord[] {
  const add = addResponse && typeof addResponse === 'object' ? addResponse as Record<string, unknown> : {};
  const config = configResponse && typeof configResponse === 'object' ? configResponse as Record<string, unknown> : {};
  const records = [
    ...parseStoreDomainDnsRecords(config.recommendedRecords),
    ...parseStoreDomainDnsRecords(config.records)
  ];

  const verification = Array.isArray(add.verification) ? add.verification : [];
  for (const item of verification) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const challenge = item as Record<string, unknown>;
    if (typeof challenge.type === 'string' && typeof challenge.domain === 'string' && typeof challenge.value === 'string') {
      records.push({ type: challenge.type.toUpperCase(), name: challenge.domain, value: challenge.value });
    }
  }

  const unique = new Map(records.map(row => [row.type + ':' + row.name + ':' + row.value, row]));
  return [...unique.values()].slice(0, 20);
}
