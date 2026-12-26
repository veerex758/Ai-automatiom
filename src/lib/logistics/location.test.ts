import { describe, expect, it } from 'vitest';
import { normalizeDeliveryLocation } from './location';
import { createDeliveryDestinationFingerprint } from './fingerprints';

const address = {
  recipient_name: 'Test Buyer',
  phone: '+2348012345678',
  address_line1: '12 Example Road',
  city: 'Abuja',
  region: 'FCT',
  country_code: 'NG' as const
};

describe('one-time delivery location', () => {
  it('allows checkout without GPS when the customer does not share a location', () => {
    expect(normalizeDeliveryLocation(undefined)).toBeNull();
    expect(normalizeDeliveryLocation(null)).toBeNull();
    expect(createDeliveryDestinationFingerprint(address)).toBe(
      createDeliveryDestinationFingerprint(address, null)
    );
  });

  it('normalizes valid coordinates and device-reported accuracy', () => {
    expect(normalizeDeliveryLocation({
      latitude: 9.07654321,
      longitude: 7.39861234,
      accuracy_meters: 44.2
    })).toEqual({
      latitude: 9.076543,
      longitude: 7.398612,
      accuracy_meters: 45
    });
  });

  it.each([
    { latitude: 91, longitude: 7.3, accuracy_meters: 20 },
    { latitude: 9.0, longitude: -181, accuracy_meters: 20 },
    { latitude: 9.0, longitude: 7.3, accuracy_meters: 0 },
    { latitude: 9.0, longitude: 7.3, accuracy_meters: 251 },
    { latitude: Number.NaN, longitude: 7.3, accuracy_meters: 20 },
    { latitude: 9.0, longitude: Number.POSITIVE_INFINITY, accuracy_meters: 20 }
  ])('rejects invalid or low-accuracy location data %#', (invalid) => {
    expect(() => normalizeDeliveryLocation(invalid)).toThrow(/valid coordinates|accuracy/);
  });

  it('binds the GPS point to the delivery quote so a different point cannot consume it', () => {
    const first = normalizeDeliveryLocation({
      latitude: 9.0765,
      longitude: 7.3986,
      accuracy_meters: 45
    });
    const second = normalizeDeliveryLocation({
      latitude: 9.0766,
      longitude: 7.3986,
      accuracy_meters: 45
    });
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(createDeliveryDestinationFingerprint(address, first))
      .not.toBe(createDeliveryDestinationFingerprint(address, second));
  });

  it('keeps the same normalized location stable across the quote and checkout requests', () => {
    const first = normalizeDeliveryLocation({
      latitude: 9.07654321,
      longitude: 7.39861234,
      accuracy_meters: 44.2
    });
    const repeated = normalizeDeliveryLocation({
      latitude: 9.07654321,
      longitude: 7.39861234,
      accuracy_meters: 44.2
    });
    expect(createDeliveryDestinationFingerprint(address, first))
      .toBe(createDeliveryDestinationFingerprint(address, repeated));
  });
});
