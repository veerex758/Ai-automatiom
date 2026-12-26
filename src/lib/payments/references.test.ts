import { describe, expect, it } from 'vitest';
import { createCommerceProviderReference } from '@/lib/payments/references';

describe('createCommerceProviderReference', () => {
  it('creates a lowercase hyphenated commerce reference from a UUID', () => {
    const reference = createCommerceProviderReference('550e8400-e29b-41d4-a716-446655440000');

    expect(reference).toBe('commerce-550e8400e29b41d4a716446655440000');
    expect(reference).toMatch(/^commerce-[a-f0-9]{32}$/);
  });

  it('rejects invalid UUID seeds rather than creating unsafe provider references', () => {
    expect(() => createCommerceProviderReference('not-a-uuid')).toThrow('A valid UUID is required');
  });
});
