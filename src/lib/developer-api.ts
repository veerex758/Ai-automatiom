import { createHash, randomBytes } from 'node:crypto';

export const DEVELOPER_API_SCOPES = ['catalog:read', 'orders:read'] as const;
export type DeveloperApiScope = typeof DEVELOPER_API_SCOPES[number];

const API_KEY_PATTERN = /^cm_live_[A-Za-z0-9_-]{43}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type DeveloperApiCursor = { created_at: string; id: string };

export function createDeveloperApiCredential() {
  const secret = randomBytes(32).toString('base64url');
  const token = 'cm_live_' + secret;
  return {
    token,
    keyPrefix: token.slice(0, 16),
    keyHash: hashDeveloperApiCredential(token)
  };
}

export function hashDeveloperApiCredential(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function isDeveloperApiCredential(value: string): boolean {
  return API_KEY_PATTERN.test(value);
}

export function parseDeveloperApiScopes(value: unknown): DeveloperApiScope[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > DEVELOPER_API_SCOPES.length) return null;
  if (value.some((item) => typeof item !== 'string' || !DEVELOPER_API_SCOPES.includes(item as DeveloperApiScope))) return null;
  const unique = [...new Set(value as DeveloperApiScope[])];
  return unique.length === value.length ? unique : null;
}

export function encodeDeveloperApiCursor(cursor: DeveloperApiCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeDeveloperApiCursor(value: string | null): DeveloperApiCursor | null | undefined {
  if (value === null) return null;
  if (!value || value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) return undefined;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const cursor = parsed as Record<string, unknown>;
    if (typeof cursor.created_at !== 'string' || typeof cursor.id !== 'string' || !UUID_PATTERN.test(cursor.id)) return undefined;
    const date = new Date(cursor.created_at);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== cursor.created_at) return undefined;
    return { created_at: cursor.created_at, id: cursor.id };
  } catch {
    return undefined;
  }
}
