import { createHmac, timingSafeEqual } from 'node:crypto';

const PAYSTACK_TIMESTAMP_TOLERANCE_SECONDS = 300;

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
 * Verify Paystack's timestamped Paystack-Signature header. The signed message
 * is the timestamp, a period, and the exact raw request body. The legacy
 * x-paystack-signature is accepted only when the modern header is absent.
 */
export function verifyPaystackSignature(
  rawBody: string | Uint8Array,
  headers: Headers,
  paystackSecretKey?: string,
  webhookSigningSecret?: string,
  nowSeconds = Math.floor(Date.now() / 1000)
) {
  const bodyBytes = Buffer.from(rawBody);
  const modernHeader = headers.get('paystack-signature');

  // Never downgrade to the legacy header when a modern header was supplied,
  // even if that modern header is malformed or fails verification.
  if (modernHeader !== null) {
    if (!webhookSigningSecret) return false;

    const fields = modernHeader.split(',').map((field) => field.trim());
    const timestamps = fields.filter((field) => field.startsWith('t='));
    const signatures = fields.filter((field) => field.startsWith('v1='));

    if (timestamps.length !== 1 || signatures.length === 0) return false;

    const timestampText = timestamps[0].slice(2);
    if (!/^\d{1,12}$/.test(timestampText)) return false;

    const timestamp = Number(timestampText);
    if (!Number.isSafeInteger(timestamp)
      || Math.abs(nowSeconds - timestamp) > PAYSTACK_TIMESTAMP_TOLERANCE_SECONDS) {
      return false;
    }

    const signedPayload = Buffer.concat([
      Buffer.from(timestampText + '.', 'utf8'),
      bodyBytes
    ]);
    const expected = createHmac('sha512', webhookSigningSecret)
      .update(signedPayload)
      .digest('hex');

    return signatures.some((field) => {
      const value = field.slice(3);
      const separator = value.indexOf(':');
      if (separator < 1) return false;
      const keyId = value.slice(0, separator);
      const signatureHex = value.slice(separator + 1);
      return Boolean(keyId) && safeEqualHex(expected, signatureHex);
    });
  }

  // Transitional support for Paystack's deprecated signature header. This
  // path is used only until Paystack sends the timestamped header.
  const legacySignature = headers.get('x-paystack-signature');
  if (!legacySignature || !paystackSecretKey) return false;

  const expectedLegacy = createHmac('sha512', paystackSecretKey)
    .update(bodyBytes)
    .digest('hex');
  return safeEqualHex(expectedLegacy, legacySignature);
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
