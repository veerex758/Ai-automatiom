import { describe, expect, it } from 'vitest';
import {
  classifyStoreDomainCertificate,
  isPublicIpv4Address
} from './store-domain-ssl';

const NOW = new Date('2026-12-21T00:00:00.000Z');
const base = {
  authorized: true,
  identityValid: true,
  validFrom: '2026-01-01T00:00:00.000Z',
  expiresAt: '2027-06-01T00:00:00.000Z',
  fingerprint: 'AA:BB:CC'
};

describe('store-domain SSL monitoring', () => {
  it('accepts only public IPv4 addresses for the pinned TLS probe', () => {
    expect(isPublicIpv4Address('76.76.21.21')).toBe(true);
    for (const address of [
      '127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1',
      '169.254.1.1', '100.64.0.1', '192.0.2.1', '224.0.0.1',
      '255.255.255.255', '::1', 'not-an-ip'
    ]) expect(isPublicIpv4Address(address)).toBe(false);
  });

  it('classifies valid, expiring, expired and invalid certificates', () => {
    expect(classifyStoreDomainCertificate(base, NOW)).toBe('active');
    expect(classifyStoreDomainCertificate({
      ...base, expiresAt: '2027-01-10T00:00:00.000Z'
    }, NOW)).toBe('expiring');
    expect(classifyStoreDomainCertificate({
      ...base, expiresAt: '2026-12-20T00:00:00.000Z'
    }, NOW)).toBe('expired');
    expect(classifyStoreDomainCertificate({
      ...base, identityValid: false
    }, NOW)).toBe('error');
    expect(classifyStoreDomainCertificate({
      ...base, authorized: false
    }, NOW)).toBe('error');
    expect(classifyStoreDomainCertificate({
      ...base, validFrom: '2027-01-01T00:00:00.000Z'
    }, NOW)).toBe('error');
  });
});
