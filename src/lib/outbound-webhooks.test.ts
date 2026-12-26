import { describe, expect, it } from 'vitest';
import {
  calculateWebhookRetryDelaySeconds,
  createCommerceWebhookSecret,
  decryptCommerceWebhookSecret,
  encryptCommerceWebhookSecret,
  isPublicWebhookIp,
  normalizeWebhookUrl,
  parseCommerceWebhookEvents,
  signCommerceWebhook
} from './outbound-webhooks';

const encryptionKey = Buffer.alloc(32, 7).toString('base64');

describe('outbound webhook security helpers', () => {
  it('accepts HTTPS public URLs and rejects local, private, credentialed or non-HTTPS destinations', () => {
    expect(normalizeWebhookUrl('https://hooks.example.com/events')).toBe('https://hooks.example.com/events');
    for (const value of [
      'http://hooks.example.com/events',
      'https://127.0.0.1/hooks',
      'https://localhost/hooks',
      'https://service.internal/hooks',
      'https://user:pass@hooks.example.com/hooks',
      'https://hooks.example.com:8443/hooks',
      'https://hooks.example.com/hooks?token=secret',
      'https://hooks.example.com/hooks#fragment'
    ]) expect(normalizeWebhookUrl(value)).toBeNull();
  });

  it('accepts only unique known webhook event subscriptions', () => {
    expect(parseCommerceWebhookEvents(['orders.created','products.updated'])).toEqual(['orders.created','products.updated']);
    expect(parseCommerceWebhookEvents(['orders.created','orders.created'])).toBeNull();
    expect(parseCommerceWebhookEvents(['orders.deleted'])).toBeNull();
    expect(parseCommerceWebhookEvents([])).toBeNull();
  });

  it('encrypts endpoint secrets with authenticated encryption and detects tampering', () => {
    const secret = createCommerceWebhookSecret();
    const encrypted = encryptCommerceWebhookSecret(secret, encryptionKey);
    expect(secret.startsWith('whsec_')).toBe(true);
    expect(encrypted.ciphertext).not.toContain(secret);
    expect(decryptCommerceWebhookSecret(encrypted, encryptionKey)).toBe(secret);
    expect(() => decryptCommerceWebhookSecret({ ...encrypted, authTag: Buffer.alloc(16).toString('base64') }, encryptionKey)).toThrow();
    expect(() => encryptCommerceWebhookSecret(secret, Buffer.alloc(8).toString('base64'))).toThrow();
  });

  it('signs a timestamp and the exact raw payload using HMAC SHA-256', () => {
    const signature = signCommerceWebhook('secret', 123, '{"event":"orders.created"}');
    expect(signature).toMatch(/^v1=[0-9a-f]{64}$/);
    expect(signature).not.toBe(signCommerceWebhook('secret', 124, '{"event":"orders.created"}'));
    expect(signature).not.toBe(signCommerceWebhook('secret', 123, '{"event":"orders.updated"}'));
  });

  it('blocks private and special-use IP ranges before outbound connections', () => {
    for (const ip of ['0.0.0.0','10.0.0.1','100.64.0.1','127.0.0.1','169.254.169.254','172.16.0.1','192.168.1.2','192.0.2.1','192.88.99.1','198.18.0.1','224.0.0.1','::1','fc00::1','fe80::1','ff02::1','2001:db8::1','2002:0808:0808::1','3fff::1','64:ff9b:1::1','100::1']) {
      expect(isPublicWebhookIp(ip)).toBe(false);
    }
    expect(isPublicWebhookIp('8.8.8.8')).toBe(true);
    expect(isPublicWebhookIp('2606:4700:4700::1111')).toBe(true);
  });

  it('uses bounded exponential backoff', () => {
    expect(calculateWebhookRetryDelaySeconds(1)).toBe(10);
    expect(calculateWebhookRetryDelaySeconds(2)).toBe(20);
    expect(calculateWebhookRetryDelaySeconds(5)).toBe(160);
    expect(calculateWebhookRetryDelaySeconds(20)).toBe(21600);
    expect(() => calculateWebhookRetryDelaySeconds(0)).toThrow();
  });
});
