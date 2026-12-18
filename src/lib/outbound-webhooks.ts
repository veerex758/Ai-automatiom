import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';

export const COMMERCE_WEBHOOK_EVENTS = [
  'orders.created',
  'orders.status_changed',
  'orders.payment_status_changed',
  'products.created',
  'products.updated'
] as const;
export type CommerceWebhookEvent = typeof COMMERCE_WEBHOOK_EVENTS[number];

export function parseCommerceWebhookEvents(value: unknown): CommerceWebhookEvent[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > COMMERCE_WEBHOOK_EVENTS.length) return null;
  if (value.some(item => typeof item !== 'string' || !COMMERCE_WEBHOOK_EVENTS.includes(item as CommerceWebhookEvent))) return null;
  const unique = [...new Set(value as CommerceWebhookEvent[])];
  return unique.length === value.length ? unique : null;
}

export function normalizeWebhookUrl(input: string): string | null {
  let url: URL;
  try { url = new URL(input.trim()); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) return null;
  if (url.port && url.port !== '443') return null;
  const hostname = domainToASCII(url.hostname.toLowerCase().replace(/\.$/, ''));
  if (!hostname || isIP(hostname) || hostname.length > 253) return null;
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')
    || hostname.endsWith('.internal') || hostname.endsWith('.lan') || hostname.endsWith('.test')
    || hostname.endsWith('.invalid') || hostname.endsWith('.example')) return null;
  const labels = hostname.split('.');
  if (labels.length < 2 || labels.some(label => !label || label.length > 63
    || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) return null;
  url.hostname = hostname;
  url.port = '';
  return url.toString();
}

export function createCommerceWebhookSecret(): string {
  return 'whsec_' + randomBytes(32).toString('base64url');
}

function getEncryptionKey(encoded: string): Buffer {
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32) throw new Error('Webhook encryption key must be a base64-encoded 32-byte key.');
  return key;
}

export function encryptCommerceWebhookSecret(secret: string, encodedKey: string) {
  const key = getEncryptionKey(encodedKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64')
  };
}

export function decryptCommerceWebhookSecret(
  encrypted: { ciphertext: string; iv: string; authTag: string },
  encodedKey: string
): string {
  const key = getEncryptionKey(encodedKey);
  const iv = Buffer.from(encrypted.iv, 'base64');
  const ciphertext = Buffer.from(encrypted.ciphertext, 'base64');
  const authTag = Buffer.from(encrypted.authTag, 'base64');
  if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length < 1) {
    throw new Error('Stored webhook secret envelope is invalid.');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export function signCommerceWebhook(secret: string, timestamp: number, rawBody: string): string {
  const signature = createHmac('sha256', secret).update(String(timestamp) + '.' + rawBody, 'utf8').digest('hex');
  return 'v1=' + signature;
}

function ipv4Number(value: string): bigint | null {
  if (isIP(value) !== 4) return null;
  const parts = value.split('.').map(Number);
  return parts.reduce((result, octet) => (result << BigInt(8)) | BigInt(octet), BigInt(0));
}

function inIpv4Range(ip: bigint, network: string, prefix: number): boolean {
  const base = ipv4Number(network);
  if (base === null) return true;
  const mask = prefix === 0 ? BigInt(0) : ((BigInt(0xffffffff) << BigInt(32 - prefix)) & BigInt(0xffffffff));
  return (ip & mask) === (base & mask);
}

function ipv6Number(value: string): bigint | null {
  if (isIP(value) !== 6) return null;
  const source = value.toLowerCase().split('%')[0];
  if (source.includes('.')) return null;
  const split = source.split('::');
  if (split.length > 2) return null;
  const left = split[0] ? split[0].split(':') : [];
  const right = split.length === 2 && split[1] ? split[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0 || (split.length === 1 && missing !== 0)) return null;
  const words = [...left, ...Array(missing).fill('0'), ...right];
  if (words.length !== 8 || words.some(word => !/^[0-9a-f]{1,4}$/.test(word))) return null;
  return words.reduce((result, word) => (result << BigInt(16)) | BigInt('0x' + word), BigInt(0));
}

export function isPublicWebhookIp(value: string): boolean {
  const family = isIP(value);
  if (family === 4) {
    const ip = ipv4Number(value);
    if (ip === null) return false;
    const denied: Array<[string, number]> = [
      ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
      ['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],
      ['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],
      ['224.0.0.0',4],['240.0.0.0',4]
    ];
    return !denied.some(([network,prefix]) => inIpv4Range(ip, network, prefix));
  }
  if (family === 6) {
    const ip = ipv6Number(value);
    if (ip === null) return false;
    const prefixMatch = (network: bigint, prefix: number) =>
      (ip >> BigInt(128 - prefix)) === (network >> BigInt(128 - prefix));
    const globalUnicast = ipv6Number('2000::');
    if (globalUnicast === null || !prefixMatch(globalUnicast, 3)) return false;
    const denied: Array<[string,number]> = [
      ['::',128],['::1',128],['fc00::',7],['fe80::',10],['ff00::',8],
      ['2001:db8::',32],['::ffff:0:0',96],['2001:10::',28],['2002::',16],
      ['3fff::',20],['64:ff9b::',96],['64:ff9b:1::',48],['100::',64]
    ];
    return !denied.some(([network,prefix]) => {
      const value = ipv6Number(network);
      return value !== null && prefixMatch(value, prefix);
    });
  }
  return false;
}

export function calculateWebhookRetryDelaySeconds(attempt: number): number {
  if (!Number.isInteger(attempt) || attempt < 1) throw new Error('Attempt must be a positive integer.');
  return Math.min(21600, 10 * (2 ** Math.min(30, attempt - 1)));
}
