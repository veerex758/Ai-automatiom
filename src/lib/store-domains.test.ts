import { describe, expect, it } from 'vitest';
import { getStoreDomainDnsRecords, normalizeStoreDomain, parseStoreDomainDnsRecords } from './store-domains';

describe('custom domain validation and DNS records', () => {
  it('normalizes internationalized domains and rejects invalid hostnames', () => {
    expect(normalizeStoreDomain('  SHOP.Example.COM. ')).toBe('shop.example.com');
    expect(normalizeStoreDomain('münich.example')).toBe('xn--mnich-kva.example');
    for (const value of ['', 'https://shop.example.com', 'example.com/path', 'localhost', 'a.localhost', '127.0.0.1', 'shop.vercel.app', 'bad..example.com', '-bad.example.com', 'example']) {
      expect(normalizeStoreDomain(value)).toBeNull();
    }
  });

  it('filters malformed DNS records returned by the provider', () => {
    expect(parseStoreDomainDnsRecords([
      { type: 'TXT', name: '_vercel.shop.example.com', value: 'verify-me' },
      { type: 'CNAME', name: 'shop.example.com', value: 'cname.example.net' },
      { type: 'CAA', name: 'example.com', value: '0 issue letsencrypt.org' },
      { type: 'HTTPS', name: 'shop.example.com', value: '1 . alpn=h2' },
      { type: 'TYPE', name: 'bad', value: 'ignored' },
      null
    ])).toEqual([
      { type: 'TXT', name: '_vercel.shop.example.com', value: 'verify-me' },
      { type: 'CNAME', name: 'shop.example.com', value: 'cname.example.net' },
      { type: 'CAA', name: 'example.com', value: '0 issue letsencrypt.org' },
      { type: 'HTTPS', name: 'shop.example.com', value: '1 . alpn=h2' }
    ]);
  });

  it('maps Vercel recommendedIPv4 values to apex A records', () => {
    expect(getStoreDomainDnsRecords(
      { name: 'example.com', apexName: 'example.com' },
      { recommendedIPv4: [{ rank: '1', value: ['76.76.21.21', '76.76.21.22'] }] }
    )).toEqual([
      { type: 'A', name: '@', value: '76.76.21.21' }
    ]);
  });

  it('maps Vercel recommendedCNAME values to the subdomain label and honours rank 1', () => {
    expect(getStoreDomainDnsRecords(
      { name: 'shop.example.co.uk', apexName: 'example.co.uk' },
      { recommendedCNAME: [
        { rank: '2', value: 'secondary.example.net.' },
        { rank: '1', value: 'project-specific.vercel-dns.com.' }
      ] }
    )).toEqual([
      { type: 'CNAME', name: 'shop', value: 'project-specific.vercel-dns.com.' }
    ]);
  });

  it('merges dynamic DNS records and ownership challenges without assuming fixed targets', () => {
    const records = getStoreDomainDnsRecords(
      { verification: [{ type: 'TXT', domain: '_vercel.shop.example.com', value: 'verify-me' }] },
      { recommendedRecords: [{ type: 'CNAME', name: 'shop', value: 'project-specific.vercel-dns.net' }] }
    );
    expect(records).toEqual([
      { type: 'CNAME', name: 'shop', value: 'project-specific.vercel-dns.net' },
      { type: 'TXT', name: '_vercel.shop.example.com', value: 'verify-me' }
    ]);
    expect(getStoreDomainDnsRecords({}, {})).toEqual([]);
  });
});
