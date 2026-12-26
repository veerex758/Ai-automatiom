import { describe, expect, it } from 'vitest';
import { createShipmentHandoffCodeHash, maskNigerianPhone, normalizeNigerianPhoneForTermii } from './handoff-otp';

const shipmentId = 'f2200000-0000-4000-8000-000000000602';
const secret = 'commerce-e2e-handoff-secret-32-bytes-minimum';

describe('shipment handoff OTP hashing', () => {
  it('creates a stable keyed hash and never returns the plaintext code', () => {
    const first = createShipmentHandoffCodeHash(shipmentId, '123456', secret);
    expect(first).toBe(createShipmentHandoffCodeHash(shipmentId, '123456', secret));
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(first).not.toContain('123456');
  });

  it('binds a code to both its shipment and server secret', () => {
    const expected = createShipmentHandoffCodeHash(shipmentId, '123456', secret);
    expect(createShipmentHandoffCodeHash(shipmentId, '123457', secret)).not.toBe(expected);
    expect(createShipmentHandoffCodeHash('f2200000-0000-4000-8000-000000000603', '123456', secret)).not.toBe(expected);
    expect(createShipmentHandoffCodeHash(shipmentId, '123456', 'another-secret-value-that-is-32+')).not.toBe(expected);
  });

  it('rejects malformed shipment IDs, codes and weak secrets', () => {
    expect(() => createShipmentHandoffCodeHash('not-a-uuid', '123456', secret)).toThrow();
    expect(() => createShipmentHandoffCodeHash(shipmentId, '12345', secret)).toThrow();
    expect(() => createShipmentHandoffCodeHash(shipmentId, '12abcd', secret)).toThrow();
    expect(() => createShipmentHandoffCodeHash(shipmentId, '123456', 'short')).toThrow();
  });
});

describe('Nigerian Termii phone formatting', () => {
  it.each([
    ['08031234567', '2348031234567'],
    ['+234 803 123 4567', '2348031234567'],
    ['2348031234567', '2348031234567']
  ])('normalizes %s to %s', (input, expected) => {
    expect(normalizeNigerianPhoneForTermii(input)).toBe(expected);
  });

  it('rejects a malformed phone and masks a valid destination', () => {
    expect(() => normalizeNigerianPhoneForTermii('not a phone')).toThrow();
    expect(maskNigerianPhone('+2348031234567')).toBe('+234 ••• ••• 4567');
  });
});
