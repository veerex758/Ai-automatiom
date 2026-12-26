import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hasPaystackWebhookSigningSecrets, verifyFlutterwaveSignature, verifyPaystackSignature } from './signatures';

describe('Paystack webhook verification', () => {
  const paystackSecretKey = 'sk_test_api_secret';
  const currentWebhookSecret = 'whsec_current_test_secret';
  const previousWebhookSecret = 'whsec_previous_test_secret';
  const currentKeyId = 'whk_current_key';
  const previousKeyId = 'whk_previous_key';
  const body = '{"event":"charge.success","data":{"reference":"ref-1","amount":2500}}';
  const timestamp = 1_800_000_000;

  function modernSignature(
    rawBody: string,
    time = timestamp,
    secret = currentWebhookSecret,
    keyId = currentKeyId
  ) {
    const digest = createHmac('sha512', secret)
      .update(String(time) + '.' + rawBody)
      .digest('hex');
    return `t=${time},v1=${keyId}:${digest}`;
  }

  it('verifies the timestamped signature using a whsec_ secret without a configured key ID', () => {
    const headers = new Headers({ 'Paystack-Signature': modernSignature(body) });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, currentWebhookSecret, timestamp)).toBe(true);
  });

  it('accepts either valid signature during a two-secret rotation overlap', () => {
    const current = modernSignature(body);
    const previous = modernSignature(body, timestamp, previousWebhookSecret, previousKeyId);
    const headers = new Headers({
      'Paystack-Signature': `t=${timestamp},${current.slice(current.indexOf(',') + 1)},${previous.slice(previous.indexOf(',') + 1)}`
    });
    const bothSecrets = JSON.stringify([currentWebhookSecret, previousWebhookSecret]);

    expect(verifyPaystackSignature(body, headers, paystackSecretKey, bothSecrets, timestamp)).toBe(true);
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, currentWebhookSecret, timestamp)).toBe(true);
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, JSON.stringify([previousWebhookSecret]), timestamp)).toBe(true);
  });

  it('rejects an invalid signing key ID format', () => {
    const signature = modernSignature(body, timestamp, currentWebhookSecret, 'not-a-whk-id');
    const headers = new Headers({ 'Paystack-Signature': signature });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, currentWebhookSecret, timestamp)).toBe(false);
  });

  it('ignores unknown header fields while verifying every valid v1 entry', () => {
    const signature = modernSignature(body);
    const headers = new Headers({
      'Paystack-Signature': `future=ignored,t=${timestamp},v1=${currentKeyId}:${signature.split(':')[1]},extra=ignored`
    });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, currentWebhookSecret, timestamp)).toBe(true);
  });

  it('rejects duplicate timestamps and non-lowercase or malformed signature hex', () => {
    const digest = modernSignature(body).split(':')[1];
    const duplicateTimestamp = new Headers({
      'Paystack-Signature': `t=${timestamp},t=${timestamp},v1=${currentKeyId}:${digest}`
    });
    const uppercaseDigest = new Headers({
      'Paystack-Signature': `t=${timestamp},v1=${currentKeyId}:${digest.toUpperCase()}`
    });
    const malformedDigest = new Headers({
      'Paystack-Signature': `t=${timestamp},v1=${currentKeyId}:not-a-digest`
    });
    expect(verifyPaystackSignature(body, duplicateTimestamp, paystackSecretKey, currentWebhookSecret, timestamp)).toBe(false);
    expect(verifyPaystackSignature(body, uppercaseDigest, paystackSecretKey, currentWebhookSecret, timestamp)).toBe(false);
    expect(verifyPaystackSignature(body, malformedDigest, paystackSecretKey, currentWebhookSecret, timestamp)).toBe(false);
  });

  it('rejects timestamps outside the five-minute tolerance', () => {
    const stale = new Headers({ 'Paystack-Signature': modernSignature(body, timestamp - 301) });
    const future = new Headers({ 'Paystack-Signature': modernSignature(body, timestamp + 301) });
    expect(verifyPaystackSignature(body, stale, paystackSecretKey, currentWebhookSecret, timestamp)).toBe(false);
    expect(verifyPaystackSignature(body, future, paystackSecretKey, currentWebhookSecret, timestamp)).toBe(false);
  });

  it('rejects missing, malformed and tampered timestamped signatures', () => {
    expect(verifyPaystackSignature(
      body,
      new Headers({ 'Paystack-Signature': modernSignature(body) }),
      paystackSecretKey,
      undefined,
      timestamp
    )).toBe(false);
    expect(verifyPaystackSignature(
      body,
      new Headers({ 'Paystack-Signature': `t=invalid,v1=${currentKeyId}:${'a'.repeat(128)}` }),
      paystackSecretKey,
      currentWebhookSecret,
      timestamp
    )).toBe(false);
    expect(verifyPaystackSignature(
      body + ' ',
      new Headers({ 'Paystack-Signature': modernSignature(body) }),
      paystackSecretKey,
      currentWebhookSecret,
      timestamp
    )).toBe(false);
  });

  it('does not downgrade to a valid legacy signature when a modern header is present but invalid', () => {
    const legacyDigest = createHmac('sha512', paystackSecretKey).update(body).digest('hex');
    const headers = new Headers({
      'Paystack-Signature': `t=${timestamp},v1=${currentKeyId}:${'0'.repeat(128)}`,
      'x-paystack-signature': legacyDigest
    });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, currentWebhookSecret, timestamp)).toBe(false);
  });

  it('supports the legacy x-paystack-signature only when the modern header is absent', () => {
    const digest = createHmac('sha512', paystackSecretKey).update(body).digest('hex');
    const headers = new Headers({ 'x-paystack-signature': digest });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey)).toBe(true);
  });

  it('verifies the exact raw request bytes', () => {
    const rawBody = Buffer.from(body, 'utf8');
    const headers = new Headers({ 'Paystack-Signature': modernSignature(body) });
    expect(verifyPaystackSignature(rawBody, headers, paystackSecretKey, currentWebhookSecret, timestamp)).toBe(true);
    expect(verifyPaystackSignature(
      Buffer.from(body + ' ', 'utf8'),
      headers,
      paystackSecretKey,
      currentWebhookSecret,
      timestamp
    )).toBe(false);
  });

  it('fails closed when the signing-secret configuration is missing or malformed', () => {
    const headers = new Headers({ 'Paystack-Signature': modernSignature(body) });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey)).toBe(false);
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, 'not-json', timestamp)).toBe(false);
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, '[]', timestamp)).toBe(false);
  });

  it('continues to accept the previous JSON key-ID map format during migration', () => {
    const legacyMap = JSON.stringify({ [currentKeyId]: currentWebhookSecret });
    const headers = new Headers({ 'Paystack-Signature': modernSignature(body) });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, legacyMap, timestamp)).toBe(true);
  });
});

describe('Flutterwave webhook verification', () => {
  const secret = 'configured-test-hash';

  it('verifies the documented verif-hash header', () => {
    const headers = new Headers({ 'verif-hash': secret });
    expect(verifyFlutterwaveSignature(headers, secret)).toBe(true);
  });

  it('rejects missing and incorrect secret hashes', () => {
    expect(verifyFlutterwaveSignature(new Headers(), secret)).toBe(false);
    expect(verifyFlutterwaveSignature(new Headers({ 'verif-hash': 'wrong' }), secret)).toBe(false);
  });
});

describe('Paystack signing-secret configuration', () => {
  it('accepts a single whsec_ secret without a key ID', () => {
    expect(hasPaystackWebhookSigningSecrets('whsec_current_secret')).toBe(true);
  });

  it('accepts an array of secrets for rotation overlap', () => {
    expect(hasPaystackWebhookSigningSecrets(JSON.stringify([
      'whsec_current_secret',
      'whsec_previous_secret'
    ]))).toBe(true);
  });

  it('rejects empty, malformed and incorrectly shaped configurations', () => {
    expect(hasPaystackWebhookSigningSecrets(undefined)).toBe(false);
    expect(hasPaystackWebhookSigningSecrets('{}')).toBe(false);
    expect(hasPaystackWebhookSigningSecrets('not-json')).toBe(false);
    expect(hasPaystackWebhookSigningSecrets('[]')).toBe(false);
    expect(hasPaystackWebhookSigningSecrets(JSON.stringify(['wrong-prefix']))).toBe(false);
  });
});
