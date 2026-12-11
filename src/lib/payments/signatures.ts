import { createHmac, timingSafeEqual } from 'node:crypto';

function safeEqualHex(expectedHex: string, receivedHex: string) {
  if (!/^[0-9a-f]{128}$/i.test(receivedHex)) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const received = Buffer.from(receivedHex, 'hex');
  return expected.length === received.length && timingSafeEqual(expected, received);
}

function safeEqualText(expectedText: string, receivedText: string) {
  const expected = Buffer.from(expectedText, 'utf8');
  const received = Buffer.from(receivedText, 'utf8');
  return expected.length === received.length && timingSafeEqual(expected, received);
}

/**
 * Paystack documents x-paystack-signature as HMAC-SHA512 of the exact raw
 * request body, signed with the Paystack secret key.
 */
export function verifyPaystackSignature(rawBody: string, headers: Headers, secret?: string) {
  const signature = headers.get('x-paystack-signature');
  if (!signature || !secret) return false;
  const expected = createHmac('sha512', secret).update(rawBody).digest('hex');
  return safeEqualHex(expected, signature);
}

/**
 * Flutterwave's current webhook contract sends the configured secret hash
 * unchanged in the verif-hash header. Compare it in constant time.
 */
export function verifyFlutterwaveSignature(headers: Headers, secretHash?: string) {
  if (!secretHash) return false;
  const received = headers.get('verif-hash');
  return Boolean(received && safeEqualText(secretHash, received));
}
