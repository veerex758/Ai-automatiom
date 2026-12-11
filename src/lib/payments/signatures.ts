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

export function verifyPaystackSignature(rawBody: string, headers: Headers, signingSecret?: string, legacySecret?: string, nowSeconds = Math.floor(Date.now() / 1000)) {
  const signatureHeader = headers.get('paystack-signature');
  if (signatureHeader) {
    if (!signingSecret) return false;
    const parts = signatureHeader.split(',').map((part) => part.trim());
    const timestampValue = parts.find((part) => part.startsWith('t='))?.slice(2);
    const timestamp = Number(timestampValue);
    if (!Number.isInteger(timestamp) || Math.abs(nowSeconds - timestamp) > 300) return false;
    const signatures = parts.filter((part) => part.startsWith('v1='))
      .map((part) => part.slice(3).split(':').at(-1) ?? '').filter(Boolean);
    if (!signatures.length) return false;
    const expected = createHmac('sha512', signingSecret).update(String(timestamp)).update('.').update(rawBody).digest('hex');
    return signatures.some((signature) => safeEqualHex(expected, signature));
  }
  const legacySignature = headers.get('x-paystack-signature');
  if (!legacySignature || !legacySecret) return false;
  const expected = createHmac('sha512', legacySecret).update(rawBody).digest('hex');
  return safeEqualHex(expected, legacySignature);
}

/**
 * Current Flutterwave webhooks use HMAC-SHA256 over the raw request body
 * and a base64 digest in the flutterwave-signature header.
 * The older verif-hash shared-secret header remains accepted during migration.
 */
export function verifyFlutterwaveSignature(rawBody: string, headers: Headers, secretHash?: string) {
  if (!secretHash) return false;
  const currentSignature = headers.get('flutterwave-signature');
  if (currentSignature) {
    const expected = createHmac('sha256', secretHash).update(rawBody).digest('base64');
    return safeEqualText(expected, currentSignature);
  }
  const legacySignature = headers.get('verif-hash');
  return Boolean(legacySignature && safeEqualText(secretHash, legacySignature));
}
