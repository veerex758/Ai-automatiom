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

  const currentSecrets = JSON.stringify({ [currentKeyId]: currentWebhookSecret });

  it('verifies the timestamped Paystack-Signature using its key-ID-mapped webhook signing secret', () => {
    const headers = new Headers({ 'Paystack-Signature': modernSignature(body) });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, currentSecrets, timestamp)).toBe(true);
  });

  it('accepts either valid signature during a two-secret rotation overlap', () => {
    const current = modernSignature(body);
    const previous = modernSignature(body, timestamp, previousWebhookSecret, previousKeyId);
    const headers = new Headers({
      'Paystack-Signature': `t=${timestamp},${current.slice(current.indexOf(',') + 1)},${previous.slice(previous.indexOf(',') + 1)}`
    });
    const bothSecrets = JSON.stringify({
      [currentKeyId]: currentWebhookSecret,
      [previousKeyId]: previousWebhookSecret
    });

    expect(verifyPaystackSignature(body, headers, paystackSecretKey, bothSecrets, timestamp)).toBe(true);
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, currentSecrets, timestamp)).toBe(true);
    const previousSecrets = JSON.stringify({ [previousKeyId]: previousWebhookSecret });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, previousSecrets, timestamp)).toBe(true);
  });

  it('rejects an unconfigured key ID even when a different key is configured', () => {
    const signature = modernSignature(body, timestamp, previousWebhookSecret, previousKeyId);
    const headers = new Headers({ 'Paystack-Signature': signature });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, currentSecrets, timestamp)).toBe(false);
  });

  it('rejects timestamps outside the five-minute tolerance', () => {
    const stale = new Headers({ 'Paystack-Signature': modernSignature(body, timestamp - 301) });
    const future = new Headers({ 'Paystack-Signature': modernSignature(body, timestamp + 301) });
    expect(verifyPaystackSignature(body, stale, paystackSecretKey, currentSecrets, timestamp)).toBe(false);
    expect(verifyPaystackSignature(body, future, paystackSecretKey, currentSecrets, timestamp)).toBe(false);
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
      currentSecrets,
      timestamp
    )).toBe(false);
    expect(verifyPaystackSignature(
      body + ' ',
      new Headers({ 'Paystack-Signature': modernSignature(body) }),
      paystackSecretKey,
      currentSecrets,
      timestamp
    )).toBe(false);
  });

  it('does not downgrade to a valid legacy signature when a modern header is present but invalid', () => {
    const legacyDigest = createHmac('sha512', paystackSecretKey).update(body).digest('hex');
    const headers = new Headers({
      'Paystack-Signature': `t=${timestamp},v1=${currentKeyId}:${'0'.repeat(128)}`,
      'x-paystack-signature': legacyDigest
    });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, currentSecrets, timestamp)).toBe(false);
  });

  it('supports the legacy x-paystack-signature only when the modern header is absent', () => {
    const digest = createHmac('sha512', paystackSecretKey).update(body).digest('hex');
    const headers = new Headers({ 'x-paystack-signature': digest });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey)).toBe(true);
  });

  it('verifies the exact raw request bytes', () => {
    const rawBody = Buffer.from(body, 'utf8');
    const headers = new Headers({ 'Paystack-Signature': modernSignature(body) });
    expect(verifyPaystackSignature(rawBody, headers, paystackSecretKey, currentSecrets, timestamp)).toBe(true);
    expect(verifyPaystackSignature(
      Buffer.from(body + ' ', 'utf8'),
      headers,
      paystackSecretKey,
      currentSecrets,
      timestamp
    )).toBe(false);
  });

  it('fails closed when the signing-secret map is missing or malformed', () => {
    const headers = new Headers({ 'Paystack-Signature': modernSignature(body) });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey)).toBe(false);
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, 'not-json', timestamp)).toBe(false);
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, '[]', timestamp)).toBe(false);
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
  it('accepts a non-empty key-ID to whsec_ map', () => {
    expect(hasPaystackWebhookSigningSecrets(JSON.stringify({
      whk_current: 'whsec_current_secret'
    }))).toBe(true);
  });

  it('rejects empty, malformed and incorrectly shaped maps', () => {
    expect(hasPaystackWebhookSigningSecrets(undefined)).toBe(false);
    expect(hasPaystackWebhookSigningSecrets('{}')).toBe(false);
    expect(hasPaystackWebhookSigningSecrets('not-json')).toBe(false);
    expect(hasPaystackWebhookSigningSecrets('[]')).toBe(false);
    expect(hasPaystackWebhookSigningSecrets(JSON.stringify({
      whk_bad: 'wrong-prefix'
    }))).toBe(false);
    expect(hasPaystackWebhookSigningSecrets(JSON.stringify({
      bad_key: 'whsec_secret'
    }))).toBe(false);
  });
});
