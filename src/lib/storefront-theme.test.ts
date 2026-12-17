import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STOREFRONT_THEME,
  createStorefrontSection,
  getStorefrontDraftTheme,
  getStorefrontTheme,
  hasStorefrontThemeDraft,
  moveStorefrontSection,
  publishStorefrontThemeSettings,
  parseStorefrontThemeJson,
  parseStorefrontSections,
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
    expect(getStorefrontDraftTheme(settings, 'store-a').preset).toBe('market');
    expect(getStorefrontTheme(settings, 'store-a')).toEqual(DEFAULT_STOREFRONT_THEME);
    expect(getStorefrontDraftTheme(settings, 'store-b')).toEqual(DEFAULT_STOREFRONT_THEME);
  });

  it('preserves unrelated channel settings when saving a storefront theme', () => {
    const settings = updateStorefrontThemeSettings(
      { integration: { connected: true }, storefronts: { 'store-b': DEFAULT_STOREFRONT_THEME } },
      'store-a',
      { ...DEFAULT_STOREFRONT_THEME, heroTitle: 'A better store experience' }
    );
    expect(settings.integration).toEqual({ connected: true });
    expect((settings.storefronts as Record<string, unknown>)['store-b']).toEqual(DEFAULT_STOREFRONT_THEME);
    expect((settings.storefrontDrafts as Record<string, unknown>)['store-a']).toBeDefined();
  });

  it('provides a backward-compatible default section layout for older saved designs', () => {
    const oldTheme = {
      preset: 'atelier',
      accent: 'forest',
      heroTitle: 'The original custom homepage',
      heroSubtitle: 'Copy saved by the first version of the visual editor.',
      showCategories: true
    };
    const restored = getStorefrontTheme({ storefronts: { 'store-a': oldTheme } }, 'store-a');
    expect(restored.sections.length).toBeGreaterThan(1);
    expect(restored.sections.find((section) => section.type === 'hero')?.title).toBe(oldTheme.heroTitle);
  });

  it('reorders sections without dropping any items', () => {
    const current = DEFAULT_STOREFRONT_THEME.sections;
    const next = moveStorefrontSection(current, 0, 2);
    expect(next[2].id).toBe(current[0].id);
    expect(next).toHaveLength(current.length);
    expect(current[0].id).toBe('hero-main');
  });

  it('rejects duplicate section IDs, missing product collections and hidden product collections', () => {
    const duplicate = [...DEFAULT_STOREFRONT_THEME.sections, { ...DEFAULT_STOREFRONT_THEME.sections[0] }];
    expect(parseStorefrontSections(duplicate)).toBeNull();
    expect(parseStorefrontSections(DEFAULT_STOREFRONT_THEME.sections.filter((section) => section.type !== 'featured_products'))).toBeNull();
    expect(parseStorefrontSections(DEFAULT_STOREFRONT_THEME.sections.map((section) => (
      section.type === 'featured_products' ? { ...section, enabled: false } : section
    )))).toBeNull();
  });

  it('accepts safe button destinations and rejects script or protocol-relative links', () => {
    const base = DEFAULT_STOREFRONT_THEME.sections.map((section) => section.type === 'benefits'
      ? { ...section, blocks: [{ id: 'safe-link', type: 'button' as const, content: 'Visit collection', href: '/collections/new' }] }
      : section);
    expect(parseStorefrontSections(base)).not.toBeNull();

    const unsafe = base.map((section) => section.type === 'benefits'
      ? { ...section, blocks: [{ id: 'unsafe-link', type: 'button' as const, content: 'Unsafe', href: 'javascript:alert(1)' }] }
      : section);
    expect(parseStorefrontSections(unsafe)).toBeNull();

    const protocolRelative = base.map((section) => section.type === 'benefits'
      ? { ...section, blocks: [{ id: 'external-link', type: 'button' as const, content: 'External', href: '//unsafe.example/path' }] }
      : section);
    expect(parseStorefrontSections(protocolRelative)).toBeNull();
  });

  it('creates editable sections with safe initial blocks', () => {
    const section = createStorefrontSection('benefits', 'benefits-new');
    expect(section.type).toBe('benefits');
    expect(section.blocks.length).toBeGreaterThan(0);
    expect(parseStorefrontSections([...DEFAULT_STOREFRONT_THEME.sections, section])).not.toBeNull();
  });

  it('publishes only the selected store draft and leaves its public design unchanged before publish', () => {
    const published = { ...DEFAULT_STOREFRONT_THEME, heroTitle: 'Already published design' };
    const draft = { ...DEFAULT_STOREFRONT_THEME, heroTitle: 'New draft design' };
    const settings = {
      storefronts: { 'store-a': published, 'store-b': published },
      storefrontDrafts: { 'store-a': draft, 'store-b': draft },
      integration: { connected: true }
    };
    expect(getStorefrontTheme(settings, 'store-a').heroTitle).toBe('Already published design');
    expect(hasStorefrontThemeDraft(settings, 'store-a')).toBe(true);

    const next = publishStorefrontThemeSettings(settings, 'store-a');
    expect(next).not.toBeNull();
    expect(getStorefrontTheme(next, 'store-a').heroTitle).toBe('New draft design');
    expect(getStorefrontTheme(next, 'store-b').heroTitle).toBe('Already published design');
    expect(hasStorefrontThemeDraft(next, 'store-a')).toBe(false);
    expect(hasStorefrontThemeDraft(next, 'store-b')).toBe(true);
    expect(next?.integration).toEqual({ connected: true });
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
