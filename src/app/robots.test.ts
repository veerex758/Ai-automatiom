import { describe, expect, it } from 'vitest';
import robots from './robots';

describe('Commerce robots metadata', () => {
  it('keeps public landing and storefront routes crawlable', () => {
    const config = robots();
    const rules = Array.isArray(config.rules) ? config.rules : [config.rules];
    expect(rules.some((rule) => rule.allow === '/' || (Array.isArray(rule.allow) && rule.allow.includes('/')))).toBe(true);
    expect(rules.some((rule) => rule.allow === '/s/' || (Array.isArray(rule.allow) && rule.allow.includes('/s/')))).toBe(true);
  });

  it('blocks API and auth callback endpoints without blocking pages that publish noindex metadata', () => {
    const config = robots();
    const rules = Array.isArray(config.rules) ? config.rules : [config.rules];
    const disallow = rules.flatMap((rule) =>
      typeof rule.disallow === 'string' ? [rule.disallow] : rule.disallow ?? []
    );

    expect(disallow).toContain('/api/');
    expect(disallow).toContain('/auth/');

    for (const noindexPage of [
      '/dashboard',
      '/orders',
      '/products',
      '/inventory',
      '/customers',
      '/pos',
      '/whatsapp',
      '/stores',
      '/onboarding',
      '/login',
      '/signup',
      '/payments/',
      '/order-status/'
    ]) {
      expect(disallow).not.toContain(noindexPage);
    }
  });
  it('publishes the XML sitemap location for crawlers', () => {
    expect(robots().sitemap).toMatch(/\/sitemap\.xml$/);
  });

});
