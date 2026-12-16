import { describe, expect, it } from 'vitest';
import { getCommerceSiteUrl } from './site-url';

describe('Commerce auth site URL', () => {
  it('prefers the explicitly configured site origin', () => {
    expect(getCommerceSiteUrl({
      NEXT_PUBLIC_SITE_URL: 'https://shop.example.com/',
      VERCEL_URL: 'automation-preview.vercel.app'
    })).toBe('https://shop.example.com');
  });

  it('uses the actual deployment host on Vercel when no canonical origin is configured', () => {
    expect(getCommerceSiteUrl({
      VERCEL_URL: 'automation-git-feature-victor-35bc.vercel.app'
    })).toBe('https://automation-git-feature-victor-35bc.vercel.app');
  });

  it('uses the request origin as the last deployment fallback', () => {
    expect(getCommerceSiteUrl({}, 'https://automation-preview.vercel.app/'))
      .toBe('https://automation-preview.vercel.app');
  });

  it('falls back to localhost for local development', () => {
    expect(getCommerceSiteUrl({})).toBe('http://localhost:3000');
  });

  it('permits local HTTP but requires HTTPS for remote explicit URLs', () => {
    expect(getCommerceSiteUrl({ NEXT_PUBLIC_SITE_URL: 'http://localhost:3000' }))
      .toBe('http://localhost:3000');
    expect(() => getCommerceSiteUrl({ NEXT_PUBLIC_SITE_URL: 'http://shop.example.com' }))
      .toThrow(/must use HTTPS/);
  });

  it('rejects malformed Vercel deployment hosts', () => {
    for (const host of [
      'https://automation.vercel.app',
      'automation.vercel.app/path',
      'automation.vercel.app?x=1',
      'attacker@example.com'
    ]) {
      expect(() => getCommerceSiteUrl({ VERCEL_URL: host })).toThrow(/Vercel deployment URL is invalid/);
    }
  });

  it('rejects explicit site URLs containing credentials, paths, query or fragments', () => {
    for (const url of [
      'https://user:pass@shop.example.com',
      'https://shop.example.com/path',
      'https://shop.example.com?redirect=evil',
      'https://shop.example.com/#fragment'
    ]) {
      expect(() => getCommerceSiteUrl({ NEXT_PUBLIC_SITE_URL: url })).toThrow();
    }
  });
});
