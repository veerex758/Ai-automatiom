import { describe, expect, it } from 'vitest';
import robots from './robots';

describe('Commerce robots metadata', () => {
  it('keeps public storefronts crawlable', () => {
    const config = robots();
    expect(config.rules).toMatchObject({
      userAgent: '*',
      allow: expect.arrayContaining(['/','/s/'])
    });
  });

  it('disallows private, authenticated and provider callback routes', () => {
    const config = robots();
    const disallow = Array.isArray(config.rules)
      ? config.rules.flatMap((rule) => rule.disallow ?? [])
      : config.rules.disallow ?? [];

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
