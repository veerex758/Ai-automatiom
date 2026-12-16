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

function parsePaystackWebhookSecrets(value?: string) {
  if (!value) return new Map<string, string>();

  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return new Map<string, string>();
    }

    const secrets = new Map<string, string>();
    for (const [keyId, secret] of Object.entries(parsed)) {
      if (/^whk_[A-Za-z0-9_-]{1,64}$/.test(keyId)
        && typeof secret === 'string'
        && secret.startsWith('whsec_')
        && secret.length > 'whsec_'.length) {
        secrets.set(keyId, secret);
      }
    }
    return secrets;
  } catch {
    return new Map<string, string>();
  }
}

/**
 * Returns true only when at least one well-formed Paystack signing key is
 * configured. Used by checkout to fail before creating an order when webhook
 * authenticity cannot be verified.
 */
export function hasPaystackWebhookSigningSecrets(value?: string) {
  return parsePaystackWebhookSecrets(value).size > 0;
}

/**
 * Verify Paystack's timestamped Paystack-Signature header. The signed message
 * is the timestamp, a period, and the exact raw request body. The environment
 * variable is a JSON map of signing key IDs to their whsec_ secrets so that
 * both keys can be accepted during Paystack's rotation overlap.
 *
 * The deprecated x-paystack-signature is accepted only when the modern header
 * is absent, using the Paystack API secret key.
 */
export function verifyPaystackSignature(
  rawBody: string | Uint8Array,
  headers: Headers,
  paystackSecretKey?: string,
  webhookSigningSecretsJson?: string,
  nowSeconds = Math.floor(Date.now() / 1000)
) {
  const bodyBytes = Buffer.from(rawBody);
  const modernHeader = headers.get('paystack-signature');

  // Never downgrade to the legacy header when a modern header was supplied,
  // even if that modern header is malformed or fails verification.
  if (modernHeader !== null) {
    const secrets = parsePaystackWebhookSecrets(webhookSigningSecretsJson);
    if (secrets.size === 0) return false;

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

    return signatures.some((field) => {
      const value = field.slice(3);
      const separator = value.indexOf(':');
      if (separator < 1) return false;

      const keyId = value.slice(0, separator);
      const signatureHex = value.slice(separator + 1);
      const signingSecret = secrets.get(keyId);
      if (!signingSecret) return false;

      const expected = createHmac('sha512', signingSecret)
        .update(signedPayload)
        .digest('hex');
      return safeEqualHex(expected, signatureHex);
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
