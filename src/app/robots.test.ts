import { describe, expect, it } from 'vitest';
import robots from './robots';

describe('Commerce robots metadata', () => {
  it('keeps public storefronts crawlable', () => {
    const config = robots();
    const rules = Array.isArray(config.rules) ? config.rules : [config.rules];
    expect(rules.some((rule) => rule.allow === '/' || (Array.isArray(rule.allow) && rule.allow.includes('/')))).toBe(true);
    expect(rules.some((rule) => rule.allow === '/s/' || (Array.isArray(rule.allow) && rule.allow.includes('/s/')))).toBe(true);
  });

  it('disallows private, authenticated and provider callback routes', () => {
    const config = robots();
    const rules = Array.isArray(config.rules) ? config.rules : [config.rules];
    const disallow = rules.flatMap((rule) =>
      typeof rule.disallow === 'string' ? [rule.disallow] : rule.disallow ?? []
    );

    for (const route of [
      '/api/',
      '/auth/',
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
      expect(disallow).toContain(route);
    }
  });
});
