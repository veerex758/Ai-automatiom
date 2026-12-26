import { createHmac, timingSafeEqual } from 'node:crypto';

const PAYSTACK_TIMESTAMP_TOLERANCE_SECONDS = 300;

function safeEqualHex(expectedHex: string, receivedHex: string) {
  if (!/^[0-9a-f]{128}$/.test(receivedHex)) return false;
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
 * Parse webhook signing secrets without requiring the Paystack signing key ID.
 * Paystack sends that ID in each Paystack-Signature header. Accepted formats:
 * - One whsec_... secret (normal single-key setup).
 * - A JSON array of whsec_... strings (rotation overlap).
 * - The previous JSON key-ID map format (backward compatibility).
 */
function parsePaystackWebhookSecrets(value?: string): string[] {
  if (!value) return [];

  const trimmed = value.trim();
  if (trimmed.startsWith('whsec_') && trimmed.length > 'whsec_'.length) {
    return [trimmed];
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    const candidates: unknown[] = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' && parsed !== null
        ? Object.values(parsed)
        : [];

    return [...new Set(candidates.filter(
      (secret): secret is string =>
        typeof secret === 'string'
        && secret.startsWith('whsec_')
        && secret.length > 'whsec_'.length
    ))];
  } catch {
    return [];
  }
}

/**
 * Returns true only when at least one valid Paystack webhook signing secret
 * is configured. The whk_ key ID is supplied by Paystack in each webhook
 * header; it is not a dashboard credential that the merchant must configure.
 */
export function hasPaystackWebhookSigningSecrets(value?: string) {
  return parsePaystackWebhookSecrets(value).length > 0;
}

/** Combine rotation-compatible signing secret settings without exposing raw secrets. */
export function combinePaystackWebhookSigningSecrets(...values: Array<string | undefined>) {
  const combined = [...new Set(values.flatMap((value) => parsePaystackWebhookSecrets(value)))];
  return combined.length ? JSON.stringify(combined) : undefined;
}

/**
 * Verify Paystack's timestamped Paystack-Signature header. Paystack includes
 * one or more v1 entries formatted as <key-id>:<signature>. The key ID is
 * parsed and validated, while each configured whsec_ secret is tried against
 * each signature. This supports secret rotation without requiring the key ID
 * to be copied into application configuration.
 *
 * The deprecated x-paystack-signature is accepted only when the modern header
 * is absent, using the Paystack API secret key.
 */
export function verifyPaystackSignature(
  rawBody: string | Uint8Array,
  headers: Headers,
  paystackSecretKey?: string,
  webhookSigningSecretsConfig?: string,
  nowSeconds = Math.floor(Date.now() / 1000)
) {
  const bodyBytes = Buffer.from(rawBody);
  const modernHeader = headers.get('paystack-signature');

  // Never downgrade to the legacy header when a modern header was supplied,
  // even if that modern header is malformed or fails verification.
  if (modernHeader !== null) {
    const secrets = parsePaystackWebhookSecrets(webhookSigningSecretsConfig);
    if (secrets.length === 0) return false;

    const fields = modernHeader.split(',').map((field) => field.trim());
    const timestamps = fields.filter((field) => field.startsWith('t='));
    const signatures = fields
      .filter((field) => field.startsWith('v1='))
      .map((field) => {
        const value = field.slice(3);
        const separator = value.indexOf(':');
        if (separator < 1) return null;
        const keyId = value.slice(0, separator);
        const signatureHex = value.slice(separator + 1);
        if (!/^whk_[A-Za-z0-9_-]{1,64}$/.test(keyId)
          || !/^[0-9a-f]{128}$/.test(signatureHex)) return null;
        return { keyId, signatureHex };
      })
      .filter((entry): entry is { keyId: string; signatureHex: string } => entry !== null);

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

    for (const signingSecret of secrets) {
      const expected = createHmac('sha512', signingSecret)
        .update(signedPayload)
        .digest('hex');
      if (signatures.some(({ signatureHex }) => safeEqualHex(expected, signatureHex))) {
        return true;
      }
    }
    return false;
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
export function verifyFlutterwaveSignature(headers: Headers, secretHash?: string | string[]) {
  if (!secretHash) return false;
  const received = headers.get('verif-hash');
  if (!received) return false;
  const candidates = Array.isArray(secretHash) ? secretHash : [secretHash];
  return candidates.some((candidate) => Boolean(candidate) && safeEqualText(candidate, received));
}
