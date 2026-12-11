import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyFlutterwaveSignature, verifyPaystackSignature } from './signatures';

describe('Paystack webhook verification', () => {
  const paystackSecretKey = 'sk_test_api_secret';
  const webhookSigningSecret = 'whsec_test_webhook_secret';
  const body = '{"event":"charge.success","data":{"reference":"ref-1","amount":2500}}';
  const timestamp = 1_800_000_000;

  function modernSignature(
    rawBody: string,
    time = timestamp,
    secret = webhookSigningSecret,
    keyId = 'whk_test_key'
  ) {
    const digest = createHmac('sha512', secret)
      .update(String(time) + '.' + rawBody)
      .digest('hex');
    return `t=${time},v1=${keyId}:${digest}`;
  }

  it('verifies the timestamped Paystack-Signature using the separate webhook signing secret', () => {
    const headers = new Headers({ 'Paystack-Signature': modernSignature(body) });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, webhookSigningSecret, timestamp)).toBe(true);
  });

  it('accepts a matching v1 signature among multiple rotation signatures', () => {
    const valid = modernSignature(body);
    const headers = new Headers({
      'Paystack-Signature': `t=${timestamp},v1=whk_old:${'0'.repeat(128)},${valid.slice(valid.indexOf(',') + 1)}`
    });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, webhookSigningSecret, timestamp)).toBe(true);
  });

  it('rejects timestamps outside the five-minute tolerance', () => {
    const stale = new Headers({ 'Paystack-Signature': modernSignature(body, timestamp - 301) });
    const future = new Headers({ 'Paystack-Signature': modernSignature(body, timestamp + 301) });
    expect(verifyPaystackSignature(body, stale, paystackSecretKey, webhookSigningSecret, timestamp)).toBe(false);
    expect(verifyPaystackSignature(body, future, paystackSecretKey, webhookSigningSecret, timestamp)).toBe(false);
  });

  it('rejects missing, malformed and tampered timestamped signatures', () => {
    expect(verifyPaystackSignature(
      body, new Headers({ 'Paystack-Signature': modernSignature(body) }),
      paystackSecretKey, undefined, timestamp
    )).toBe(false);
    expect(verifyPaystackSignature(
      body, new Headers({ 'Paystack-Signature': `t=invalid,v1=whk_test:${'a'.repeat(128)}` }),
      paystackSecretKey, webhookSigningSecret, timestamp
    )).toBe(false);
    expect(verifyPaystackSignature(
      body + ' ', new Headers({ 'Paystack-Signature': modernSignature(body) }),
      paystackSecretKey, webhookSigningSecret, timestamp
    )).toBe(false);
  });

  it('does not downgrade to a valid legacy signature when a modern header is present but invalid', () => {
    const legacyDigest = createHmac('sha512', paystackSecretKey).update(body).digest('hex');
    const headers = new Headers({
      'Paystack-Signature': `t=${timestamp},v1=whk_test:${'0'.repeat(128)}`,
      'x-paystack-signature': legacyDigest
    });
    expect(verifyPaystackSignature(body, headers, paystackSecretKey, webhookSigningSecret, timestamp)).toBe(false);
  });

  it('supports the legacy x-paystack-signature only when the modern header is absent', () => {
    const digest = createHmac('sha512', paystackSecretKey).update(body).digest('hex');
    expect(verifyPaystackSignature(body, new Headers({ 'x-paystack-signature': digest }), paystackSecretKey)).toBe(true);
  });

  it('verifies the exact raw request bytes', () => {
    const rawBody = Buffer.from(body, 'utf8');
    const headers = new Headers({ 'Paystack-Signature': modernSignature(body) });
    expect(verifyPaystackSignature(rawBody, headers, paystackSecretKey, webhookSigningSecret, timestamp)).toBe(true);
    expect(verifyPaystackSignature(
      Buffer.from(body + ' ', 'utf8'), headers, paystackSecretKey, webhookSigningSecret, timestamp
    )).toBe(false);
  });

  it('fails closed without a legacy key or signature', () => {
    expect(verifyPaystackSignature(body, new Headers())).toBe(false);
    expect(verifyPaystackSignature(
      body, new Headers({ 'x-paystack-signature': 'invalid' }), undefined
    )).toBe(false);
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
