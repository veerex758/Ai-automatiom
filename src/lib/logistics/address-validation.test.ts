import { describe, expect, it } from 'vitest';
import {
  isNigerianStateCode,
  isSafeAddressText,
  isValidNigerianPhone,
  isValidNigerianPostalCode,
  normalizeNigerianState
} from './address-validation';

describe('Nigerian delivery address validation', () => {
  it('normalizes and validates recognised state names and FCT', () => {
    expect(normalizeNigerianState('  kano  ')).toBe('KANO');
    expect(normalizeNigerianState('akwa   ibom')).toBe('AKWA IBOM');
    expect(isNigerianStateCode('KANO')).toBe(true);
    expect(isNigerianStateCode('FCT')).toBe(true);
    expect(isNigerianStateCode('Abuja')).toBe(false);
    expect(isNigerianStateCode('Atlantis')).toBe(false);
  });

  it('accepts Nigerian local, country-code and national-significant phone formats', () => {
    expect(isValidNigerianPhone('08031234567')).toBe(true);
    expect(isValidNigerianPhone('+234 803 123 4567')).toBe(true);
    expect(isValidNigerianPhone('8031234567')).toBe(true);
    expect(isValidNigerianPhone('1234567890')).toBe(false);
    expect(isValidNigerianPhone('0801234567')).toBe(false);
    expect(isValidNigerianPhone('+234 803 123')).toBe(false);
  });

  it('rejects control characters and out-of-range address fields', () => {
    expect(isSafeAddressText('12 Airport Road', 5, 180)).toBe(true);
    expect(isSafeAddressText('x', 5, 180)).toBe(false);
    expect(isSafeAddressText('12 Airport\nRoad', 5, 180)).toBe(false);
    expect(isSafeAddressText('x'.repeat(181), 5, 180)).toBe(false);
  });

  it('allows an omitted postcode and validates supplied Nigerian postal codes', () => {
    expect(isValidNigerianPostalCode(null)).toBe(true);
    expect(isValidNigerianPostalCode('')).toBe(true);
    expect(isValidNigerianPostalCode('900001')).toBe(true);
    expect(isValidNigerianPostalCode('900 001')).toBe(true);
    expect(isValidNigerianPostalCode('900001<script>')).toBe(false);
    expect(isValidNigerianPostalCode('9'.repeat(17))).toBe(false);
  });
});
