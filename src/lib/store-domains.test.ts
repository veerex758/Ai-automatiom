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
