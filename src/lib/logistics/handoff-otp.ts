import { createHmac } from 'node:crypto';

const SHIPMENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createShipmentHandoffCodeHash(shipmentId: string, code: string, secret: string): string {
  if (!SHIPMENT_ID_PATTERN.test(shipmentId)) throw new TypeError('A valid shipment ID is required.');
  if (!/^[0-9]{6}$/.test(code)) throw new TypeError('A six-digit handoff code is required.');
  if (typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new TypeError('The handoff OTP secret must contain at least 32 bytes.');
  }

  return createHmac('sha256', secret)
    .update('commerce-shipment-handoff-v1\\0')
    .update(shipmentId.toLowerCase())
    .update(':')
    .update(code)
    .digest('hex');
}

export function normalizeNigerianPhoneForTermii(value: string): string {
  const digits = value.replace(/[^0-9]/g, '');
  const normalized = digits.startsWith('0') && digits.length === 11
    ? '234' + digits.slice(1)
    : digits.startsWith('234') ? digits : '';
  if (!/^234[0-9]{10}$/.test(normalized)) {
    throw new TypeError('A valid Nigerian phone number is required for SMS handoff verification.');
  }
  return normalized;
}

export function maskNigerianPhone(value: string): string {
  const digits = normalizeNigerianPhoneForTermii(value);
  return '+234 ••• ••• ' + digits.slice(-4);
}
