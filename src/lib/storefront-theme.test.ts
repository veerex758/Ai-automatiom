import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STOREFRONT_THEME,
  getStorefrontTheme,
  parseStorefrontThemeJson,
  updateStorefrontThemeSettings
} from './storefront-theme';

describe('storefront theme settings', () => {
  it('returns the default for a store without a saved design', () => {
    expect(getStorefrontTheme({}, 'store-a')).toEqual(DEFAULT_STOREFRONT_THEME);
  });

  it('keeps themes isolated by store ID', () => {
    const settings = updateStorefrontThemeSettings({}, 'store-a', {
      ...DEFAULT_STOREFRONT_THEME,
      preset: 'market',
      accent: 'clay'
    });
    expect(getStorefrontTheme(settings, 'store-a').preset).toBe('market');
    expect(getStorefrontTheme(settings, 'store-b')).toEqual(DEFAULT_STOREFRONT_THEME);
  });

  it('preserves unrelated channel settings when saving a storefront theme', () => {
    const settings = updateStorefrontThemeSettings(
      { integration: { connected: true }, storefronts: { 'store-b': DEFAULT_STOREFRONT_THEME } },
      'store-a',
      { ...DEFAULT_STOREFRONT_THEME, heroTitle: 'A better store experience' }
    );
    expect(settings.integration).toEqual({ connected: true });
    expect((settings.storefronts as Record<string, unknown>)['store-b']).toEqual(DEFAULT_STOREFRONT_THEME);
  });

  it('rejects malformed or unsafe theme values', () => {
    expect(parseStorefrontThemeJson('{"preset":"unknown"}')).toBeNull();
    expect(parseStorefrontThemeJson('not-json')).toBeNull();
    expect(parseStorefrontThemeJson(JSON.stringify({
      ...DEFAULT_STOREFRONT_THEME,
      accent: 'url(javascript:alert(1))'
    }))).toBeNull();
  });
});
