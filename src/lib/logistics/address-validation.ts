import { NIGERIAN_STATES, type NigerianStateCode } from '@/lib/nigeria-states';

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

export function normalizeNigerianState(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase().replace(/\s+/g, ' ') : '';
}

export function isNigerianStateCode(value: unknown): value is NigerianStateCode {
  const normalized = normalizeNigerianState(value);
  return NIGERIAN_STATES.some(([code]) => code === normalized);
}

export function isValidNigerianPhone(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const phone = value.trim();
  if (!/^[+()\d\s-]{7,24}$/.test(phone)) return false;
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 11) return /^0[789]\d{9}$/.test(digits);
  if (digits.length === 13) return /^234[789]\d{9}$/.test(digits);
  return digits.length === 10 && /^[789]\d{9}$/.test(digits);
}

export function isSafeAddressText(value: unknown, minLength: number, maxLength: number): value is string {
  return typeof value === 'string'
    && value.length >= minLength
    && value.length <= maxLength
    && !CONTROL_CHARACTERS.test(value);
}

export function isValidNigerianPostalCode(value: unknown): boolean {
  return value === null || value === undefined || value === ''
    || (typeof value === 'string' && value.length <= 16 && /^[A-Za-z0-9 -]+$/.test(value));
}
