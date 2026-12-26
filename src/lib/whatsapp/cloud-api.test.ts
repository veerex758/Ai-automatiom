import { randomBytes, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildWhatsAppGraphUrl,
  decryptWhatsAppAccessToken,
  encryptWhatsAppAccessToken,
  isWhatsAppGlobalOptOutMessage,
  normalizeWhatsAppPhone,
  readWhatsAppGraphConfig,
  toWhatsAppRecipient,
  verifyMetaWebhookSignature
} from './cloud-api';

const workspaceId = 'fa200000-0000-4000-8000-000000000101';
const phoneNumberId = '123456789012345';

describe('WhatsApp Cloud API cryptography and validation', () => {
  it('requires a valid configured Graph API version and a 32-byte encryption key', () => {
    expect(readWhatsAppGraphConfig({ COMMERCE_WHATSAPP_GRAPH_VERSION: 'v24.0', COMMERCE_WHATSAPP_ENCRYPTION_KEY: randomBytes(32).toString('base64') })?.version).toBe('v24.0');
    expect(readWhatsAppGraphConfig({ COMMERCE_WHATSAPP_GRAPH_VERSION: 'latest', COMMERCE_WHATSAPP_ENCRYPTION_KEY: randomBytes(32).toString('base64') })).toBeNull();
    expect(readWhatsAppGraphConfig({ COMMERCE_WHATSAPP_GRAPH_VERSION: 'v24.0', COMMERCE_WHATSAPP_ENCRYPTION_KEY: randomBytes(16).toString('base64') })).toBeNull();
  });

  it('normalizes international WhatsApp numbers without accepting invalid destinations', () => {
    expect(normalizeWhatsAppPhone('+234 801 234 5678')).toBe('+2348012345678');
    expect(normalizeWhatsAppPhone('2348012345678')).toBe('+2348012345678');
    expect(normalizeWhatsAppPhone('00012345')).toBeNull();
    expect(normalizeWhatsAppPhone('123')).toBeNull();
    expect(normalizeWhatsAppPhone('+234abc8012345678')).toBeNull();
    expect(toWhatsAppRecipient('+2348012345678')).toBe('2348012345678');
    expect(toWhatsAppRecipient('2348012345678')).toBeNull();
  });

  it('recognizes explicit global opt-out commands without treating ordinary conversation as consent', () => {
    expect(isWhatsAppGlobalOptOutMessage('STOP')).toBe(true);
    expect(isWhatsAppGlobalOptOutMessage('Unsubscribe!')).toBe(true);
    expect(isWhatsAppGlobalOptOutMessage('Please stop all.')).toBe(true);
    expect(isWhatsAppGlobalOptOutMessage('stop selling shoes')).toBe(false);
    expect(isWhatsAppGlobalOptOutMessage('start')).toBe(false);
  });

  it('authenticates AES-256-GCM tokens with workspace and phone-number associated data', () => {
    const key = randomBytes(32);
    const token = 'EAA' + 'x'.repeat(100);
    const encrypted = encryptWhatsAppAccessToken(token, key, workspaceId, phoneNumberId);
    expect(decryptWhatsAppAccessToken(encrypted, key, workspaceId, phoneNumberId)).toBe(token);
    expect(() => decryptWhatsAppAccessToken(encrypted, key, workspaceId, '999999999')).toThrow(/could not be decrypted/);
    expect(() => decryptWhatsAppAccessToken(encrypted, randomBytes(32), workspaceId, phoneNumberId)).toThrow(/could not be decrypted/);
  });

  it('verifies Meta SHA-256 webhook signatures and rejects modified payloads', () => {
    const payload = Buffer.from('{"object":"whatsapp_business_account"}');
    const secret = 'test-meta-app-secret';
    const signature = 'sha256=' + createHmac('sha256', secret).update(payload).digest('hex');
    expect(verifyMetaWebhookSignature(payload, signature, secret)).toBe(true);
    expect(verifyMetaWebhookSignature(Buffer.from(payload.toString() + ' '), signature, secret)).toBe(false);
    expect(verifyMetaWebhookSignature(payload, 'sha256=00', secret)).toBe(false);
    expect(verifyMetaWebhookSignature(payload, signature, 'different-secret')).toBe(false);
  });

  it('only builds HTTPS Graph endpoints from versioned numeric resources', () => {
    expect(buildWhatsAppGraphUrl('v24.0', phoneNumberId + '/messages')).toBe(`https://graph.facebook.com/v24.0/${phoneNumberId}/messages`);
    expect(() => buildWhatsAppGraphUrl('v24.0', 'javascript:alert(1)')).toThrow();
    expect(() => buildWhatsAppGraphUrl('latest', phoneNumberId)).toThrow();
  });
});
