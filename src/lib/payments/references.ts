import { randomUUID } from 'node:crypto';

/**
 * Creates a provider transaction reference accepted by Paystack and Flutterwave.
 * Existing legacy references are not rewritten; this helper only formats new ones.
 */
export function createCommerceProviderReference(seed: string = randomUUID()): string {
  const compact = seed.replace(/-/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(compact)) {
    throw new Error('A valid UUID is required to create a commerce payment reference.');
  }
  return `commerce-${compact}`;
}
