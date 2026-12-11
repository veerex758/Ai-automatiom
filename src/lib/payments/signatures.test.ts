import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyFlutterwaveSignature, verifyPaystackSignature } from './signatures';

describe('Paystack webhook verification', () => {
  const secret = 'whsec_test_signing_secret';
  const body = '{"event":"charge.success","data":{"reference":"ref-1","amount":2500}}';

  it('verifies the timestamped signing-secret format', () => {
    const timestamp = 1_800_000_000;
    const digest = createHmac('sha512', secret).update(String(timestamp)).update('.').update(body).digest('hex');
    const headers = new Headers({ 'Paystack-Signature': \`t=\${timestamp},v1=whk_test:\${digest}\` });
    expect(verifyPaystackSignature(body, headers, secret, undefined, timestamp)).toBe(true);
  });

  it('rejects stale timestamp signatures', () => {
    const timestamp = 1_800_000_000;
    const digest = createHmac('sha512', secret).update(String(timestamp)).update('.').update(body).digest('hex');
    const headers = new Headers({ 'Paystack-Signature': \`t=\${timestamp},v1=whk_test:\${digest}\` });
    expect(verifyPaystackSignature(body, headers, secret, undefined, timestamp + 301)).toBe(false);
  });

  it('supports the legacy raw-body HMAC signature', () => {
    const legacySecret = 'sk_test_legacy';
    const digest = createHmac('sha512', legacySecret).update(body).digest('hex');
    const headers = new Headers({ 'x-paystack-signature': digest });
    expect(verifyPaystackSignature(body, headers, undefined, legacySecret)).toBe(true);
  });

  it('rejects tampered raw payloads', () => {
    const timestamp = 1_800_000_000;
    const digest = createHmac('sha512', secret).update(String(timestamp)).update('.').update(body).digest('hex');
    const headers = new Headers({ 'Paystack-Signature': \`t=\${timestamp},v1=whk_test:\${digest}\` });
    expect(verifyPaystackSignature(body + ' ', headers, secret, undefined, timestamp)).toBe(false);
  });
});

describe('Flutterwave webhook verification', () => {
  const secret = 'configured-test-hash';
  const body = '{"type":"charge.completed","data":{"id":"chg_Hq4oBRTJ4r"}}';

  it('verifies the current raw-body HMAC-SHA256 base64 signature', () => {
    const signature = createHmac('sha256', secret).update(body).digest('base64');
    const headers = new Headers({ 'flutterwave-signature': signature });
    expect(verifyFlutterwaveSignature(body, headers, secret)).toBe(true);
  });

  it('rejects a tampered raw body and a wrong signature', () => {
    const signature = createHmac('sha256', secret).update(body).digest('base64');
    const headers = new Headers({ 'flutterwave-signature': signature });
    expect(verifyFlutterwaveSignature(body + ' ', headers, secret)).toBe(false);
    expect(verifyFlutterwaveSignature(body, new Headers({ 'flutterwave-signature': 'wrong' }), secret)).toBe(false);
  });

  it('retains legacy verif-hash compatibility during migration', () => {
    const headers = new Headers({ 'verif-hash': secret });
    expect(verifyFlutterwaveSignature(body, headers, secret)).toBe(true);
  });
});
