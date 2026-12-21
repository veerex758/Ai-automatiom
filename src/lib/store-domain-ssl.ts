import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import tls from 'node:tls';

export type StoreDomainSslStatus = 'pending' | 'active' | 'expiring' | 'expired' | 'error';
export type StoreDomainSslSnapshot = {
  status: StoreDomainSslStatus;
  validFrom: string | null;
  expiresAt: string | null;
  fingerprint: string | null;
  errorCode: string | null;
  checkedAt: string;
};

type CertificateFacts = {
  authorized: boolean;
  identityValid: boolean;
  validFrom: string;
  expiresAt: string;
  fingerprint: string;
};

function ipv4Number(address: string): number | null {
  if (isIP(address) !== 4) return null;
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

export function isPublicIpv4Address(address: string): boolean {
  const ip = ipv4Number(address);
  if (ip === null) return false;
  const blocked: Array<[number, number]> = [
    [0x00000000, 8], [0x0a000000, 8], [0x64400000, 10], [0x7f000000, 8],
    [0xa9fe0000, 16], [0xac100000, 12], [0xc0000000, 24], [0xc0000200, 24],
    [0xc0586300, 24], [0xc0a80000, 16], [0xc6120000, 15], [0xc6336400, 24],
    [0xcb007100, 24], [0xe0000000, 4], [0xf0000000, 4]
  ];
  return !blocked.some(([network, prefix]) => {
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    return (ip & mask) === (network & mask);
  });
}

export function classifyStoreDomainCertificate(
  facts: CertificateFacts,
  now = new Date(),
  warningDays = 30
): StoreDomainSslStatus {
  const validFrom = Date.parse(facts.validFrom);
  const expiresAt = Date.parse(facts.expiresAt);
  if (!Number.isFinite(validFrom) || !Number.isFinite(expiresAt)
    || expiresAt <= validFrom || validFrom > now.getTime()) return 'error';
  // An expired certificate is an expiry incident even though TLS authorization
  // necessarily fails once the certificate validity window has closed.
  if (expiresAt <= now.getTime()) return 'expired';
  if (!facts.authorized || !facts.identityValid || !facts.fingerprint) return 'error';
  if (expiresAt - now.getTime() <= warningDays * 24 * 60 * 60 * 1000) return 'expiring';
  return 'active';
}

/**
 * Inspect the certificate actually served for a custom host. DNS is resolved
 * once and only a public IPv4 address is connected to, preventing DNS rebinding
 * from turning this outbound health check into a private-network request.
 */
export async function inspectStoreDomainSsl(
  domain: string,
  now = new Date()
): Promise<StoreDomainSslSnapshot> {
  const checkedAt = now.toISOString();
  try {
    const addresses = await lookup(domain, { all: true, verbatim: true });
    const address = addresses.find(candidate => isPublicIpv4Address(candidate.address));
    if (!address) {
      return { status: 'error', validFrom: null, expiresAt: null, fingerprint: null, errorCode: 'no_public_ipv4', checkedAt };
    }

    const certificate = await new Promise<{
      authorized: boolean;
      validFrom: string;
      expiresAt: string;
      fingerprint: string;
      identityValid: boolean;
    }>((resolve, reject) => {
      const socket = tls.connect({
        host: address.address,
        port: 443,
        servername: domain,
        rejectUnauthorized: false,
        timeout: 8000
      });
      let settled = false;
      const finish = (error?: Error, value?: {
        authorized: boolean;
        validFrom: string;
        expiresAt: string;
        fingerprint: string;
        identityValid: boolean;
      }) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (error) reject(error);
        else if (value) resolve(value);
        else reject(new Error('certificate_unavailable'));
      };
      socket.setTimeout(8000, () => finish(new Error('tls_timeout')));
      socket.once('error', error => finish(error));
      socket.once('secureConnect', () => {
        const peer = socket.getPeerCertificate();
        const identityError = tls.checkServerIdentity(domain, peer);
        if (!peer || !peer.valid_from || !peer.valid_to || !peer.fingerprint256) {
          finish(new Error('certificate_unavailable'));
          return;
        }
        finish(undefined, {
          authorized: socket.authorized,
          validFrom: peer.valid_from,
          expiresAt: peer.valid_to,
          fingerprint: peer.fingerprint256,
          identityValid: identityError === undefined
        });
      });
    });

    const status = classifyStoreDomainCertificate(certificate, now);
    return {
      status,
      validFrom: Number.isFinite(Date.parse(certificate.validFrom)) ? new Date(certificate.validFrom).toISOString() : null,
      expiresAt: Number.isFinite(Date.parse(certificate.expiresAt)) ? new Date(certificate.expiresAt).toISOString() : null,
      fingerprint: certificate.fingerprint.slice(0, 128),
      errorCode: status === 'error' ? 'certificate_validation_failed' : null,
      checkedAt
    };
  } catch (error) {
    const code = error instanceof Error && error.message === 'tls_timeout'
      ? 'tls_timeout'
      : 'tls_connection_failed';
    return { status: 'error', validFrom: null, expiresAt: null, fingerprint: null, errorCode: code, checkedAt };
  }
}
