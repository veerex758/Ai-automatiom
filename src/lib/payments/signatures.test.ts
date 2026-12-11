import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyFlutterwaveSignature, verifyPaystackSignature } from './signatures';

describe('Paystack webhook verification', () => {
  const secret = 'sk_test_webhook_secret';
  const body = '{"event":"charge.success","data":{"reference":"ref-1","amount":2500}}';

  it('verifies the documented x-paystack-signature raw-body HMAC', () => {
    const digest = createHmac('sha512', secret).update(body).digest('hex');
    const headers = new Headers({ 'x-paystack-signature': digest });
    expect(verifyPaystackSignature(body, headers, secret)).toBe(true);
  });

  it('rejects missing, incorrect and tampered signatures', () => {
    const digest = createHmac('sha512', secret).update(body).digest('hex');
    expect(verifyPaystackSignature(body, new Headers(), secret)).toBe(false);
    expect(verifyPaystackSignature(body, new Headers({ 'x-paystack-signature': 'wrong' }), secret)).toBe(false);
    expect(verifyPaystackSignature(body + ' ', new Headers({ 'x-paystack-signature': digest }), secret)).toBe(false);
  });

  it('fails closed without a configured secret', () => {
    const digest = createHmac('sha512', secret).update(body).digest('hex');
    expect(verifyPaystackSignature(body, new Headers({ 'x-paystack-signature': digest }))).toBe(false);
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
