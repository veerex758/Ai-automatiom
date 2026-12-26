import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type EncryptedWhatsAppToken = {
  ciphertext: string;
  iv: string;
  tag: string;
};

export type WhatsAppGraphConfig = {
  version: string;
  encryptionKey: Buffer;
};

export function readWhatsAppGraphConfig(env: Record<string, string | undefined> = process.env): WhatsAppGraphConfig | null {
  const version = env.COMMERCE_WHATSAPP_GRAPH_VERSION?.trim() ?? '';
  const encodedKey = env.COMMERCE_WHATSAPP_ENCRYPTION_KEY?.trim() ?? '';
  if (!/^v[0-9]{1,3}\.[0-9]{1,2}$/.test(version) || !encodedKey) return null;
  let encryptionKey: Buffer;
  try { encryptionKey = Buffer.from(encodedKey, 'base64'); }
  catch { return null; }
  if (encryptionKey.length !== 32 || encryptionKey.toString('base64') !== encodedKey) return null;
  return { version, encryptionKey };
}

export function normalizeWhatsAppPhone(value: string): string | null {
  const cleaned = value.trim();
  if (!cleaned || !/^\+?[0-9\s().-]+$/.test(cleaned)) return null;
  const digits = cleaned.replace(/[^0-9]/g, '');
  if (!/^[1-9][0-9]{7,14}$/.test(digits)) return null;
  return '+' + digits;
}

export function isWhatsAppGlobalOptOutMessage(value: string): boolean {
  const command = value.trim().toLocaleLowerCase('en-US').replace(/[.!?\s]+$/g, '');
  return ['stop', 'unsubscribe', 'cancel', 'end', 'quit', 'stop all', 'please stop all'].includes(command);
}

export function toWhatsAppRecipient(phoneE164: string): string | null {
  return /^\+[1-9][0-9]{7,14}$/.test(phoneE164) ? phoneE164.slice(1) : null;
}

export function verifyMetaWebhookSignature(rawBody: Buffer, signatureHeader: string | null, appSecret: string): boolean {
  if (!signatureHeader || !/^sha256=[0-9a-f]{64}$/i.test(signatureHeader) || !appSecret) return false;
  const supplied = Buffer.from(signatureHeader.slice(7), 'hex');
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function aad(workspaceId: string, phoneNumberId: string) {
  return Buffer.from(`commerce-whatsapp:v1:${workspaceId}:${phoneNumberId}`, 'utf8');
}

export function encryptWhatsAppAccessToken(
  token: string,
  key: Buffer,
  workspaceId: string,
  phoneNumberId: string
): EncryptedWhatsAppToken {
  if (key.length !== 32 || token.length < 20 || token.length > 4096) throw new Error('Invalid WhatsApp token encryption input.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad(workspaceId, phoneNumberId));
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64')
  };
}

export function decryptWhatsAppAccessToken(
  encrypted: EncryptedWhatsAppToken,
  key: Buffer,
  workspaceId: string,
  phoneNumberId: string
): string {
  if (key.length !== 32) throw new Error('WhatsApp encryption is not configured.');
  try {
    const iv = Buffer.from(encrypted.iv, 'base64');
    const tag = Buffer.from(encrypted.tag, 'base64');
    const ciphertext = Buffer.from(encrypted.ciphertext, 'base64');
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length < 20 || ciphertext.length > 4096) {
      throw new Error('Invalid ciphertext shape.');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(aad(workspaceId, phoneNumberId));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('WhatsApp access token could not be decrypted. Reconnect the WhatsApp account.');
  }
}

export function buildWhatsAppGraphUrl(version: string, resource: string) {
  if (!/^v[0-9]{1,3}\.[0-9]{1,2}$/.test(version)) throw new Error('Invalid WhatsApp Graph API version.');
  const [path, query = ''] = resource.split('?', 2);
  if (!/^[0-9]{5,40}(?:\/[a-z_]+)?$/i.test(path) || resource.length > 300) {
    throw new Error('Invalid WhatsApp Graph API resource.');
  }
  const params = new URLSearchParams(query);
  for (const [key, value] of params.entries()) {
    if (!/^[a-z_]{1,32}$/i.test(key) || !/^[a-z0-9_,.:-]{1,120}$/i.test(value)) {
      throw new Error('Invalid WhatsApp Graph API query parameters.');
    }
  }
  const suffix = params.size ? '?' + params.toString() : '';
  return `https://graph.facebook.com/${version}/${path}${suffix}`;
}
