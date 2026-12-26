import { describe, expect, it } from 'vitest';
import {
  createDeveloperApiCredential,
  decodeDeveloperApiCursor,
  encodeDeveloperApiCursor,
  hashDeveloperApiCredential,
  isDeveloperApiCredential,
  parseDeveloperApiScopes
} from './developer-api';

describe('developer API credential safety', () => {
  it('generates a one-time secret with a deterministic hash and non-secret prefix', () => {
    const first = createDeveloperApiCredential();
    const second = createDeveloperApiCredential();
    expect(isDeveloperApiCredential(first.token)).toBe(true);
    expect(first.token).not.toBe(second.token);
    expect(first.keyHash).toBe(hashDeveloperApiCredential(first.token));
    expect(first.keyPrefix).toBe(first.token.slice(0, 16));
    expect(first.keyHash).not.toContain(first.token);
  });

  it('accepts only unique known read scopes', () => {
    expect(parseDeveloperApiScopes(['catalog:read'])).toEqual(['catalog:read']);
    expect(parseDeveloperApiScopes(['catalog:read', 'orders:read'])).toEqual(['catalog:read', 'orders:read']);
    expect(parseDeveloperApiScopes(['catalog:read', 'catalog:read'])).toBeNull();
    expect(parseDeveloperApiScopes(['orders:write'])).toBeNull();
    expect(parseDeveloperApiScopes([])).toBeNull();
  });

  it('round-trips keyset cursors and rejects malformed cursor input', () => {
    const cursor = { created_at: '2026-12-18T12:30:00.000Z', id: 'f3a1ca72-e2df-4a40-8c8b-6ed84bc25f6a' };
    expect(decodeDeveloperApiCursor(encodeDeveloperApiCursor(cursor))).toEqual(cursor);
    expect(decodeDeveloperApiCursor(null)).toBeNull();
    expect(decodeDeveloperApiCursor('not-a-cursor')).toBeUndefined();
    expect(decodeDeveloperApiCursor(encodeDeveloperApiCursor({ ...cursor, id: 'invalid' }))).toBeUndefined();
  });
});
