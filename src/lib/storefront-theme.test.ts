import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STOREFRONT_THEME,
  STOREFRONT_STARTER_TEMPLATES,
  STOREFRONT_STARTER_TEMPLATE_VISUALS,
  applyStorefrontStarterTemplate,
  createStorefrontSection,
  saveStorefrontThemeVariant,
  duplicateStorefrontThemeVariant,
  removeStorefrontThemeVariant,
  applyStorefrontThemeVariant,
  normalizeStorefrontVideoUrl,
  storefrontThemeReferencesAsset,
  getStorefrontThemeAssetIds,
  getStorefrontDraftTheme,
  getStorefrontTheme,
  hasStorefrontThemeDraft,
  moveStorefrontSection,
  publishStorefrontThemeSettings,
  parseStorefrontThemeJson,
  parseStorefrontSections,
  parseStorefrontTheme,
  parseStorefrontPages,
  getStorefrontThemeRevisions,
  saveStorefrontThemeSettings,
  restoreStorefrontThemeRevisionSettings,
  updateStorefrontThemeSettings,
  createStorefrontThemeRevisionSettings,
  getStorefrontThemeConcurrencyState,
  summarizeStorefrontThemeChanges
} from './storefront-theme';

describe('storefront theme settings', () => {
  it('saves, duplicates and switches reusable theme styles without changing page content', () => {
    const withVariant = saveStorefrontThemeVariant(DEFAULT_STOREFRONT_THEME, 'Campaign', 'theme-campaign');
    const duplicated = duplicateStorefrontThemeVariant(withVariant, 'theme-campaign', 'Copy of Campaign', 'theme-copy');
    const changed = applyStorefrontThemeVariant({ ...duplicated, pages: [{ ...DEFAULT_STOREFRONT_THEME.pages[0], title: 'Preserved story' }] }, 'theme-copy');
    expect(duplicated.savedThemes).toHaveLength(2);
    const secondCopy = duplicateStorefrontThemeVariant(duplicated, 'theme-campaign', 'Copy of Campaign', 'theme-copy-2');
    expect(secondCopy.savedThemes?.[2].name).toBe('Copy of Campaign (2)');
    expect(removeStorefrontThemeVariant(secondCopy, 'theme-copy').savedThemes).toHaveLength(2);
    expect(changed.preset).toBe('atelier');
    expect(changed.pages[0].title).toBe('Preserved story');
    expect(changed.sections).toEqual(DEFAULT_STOREFRONT_THEME.sections);
  });

  it('limits saved theme variants and rejects duplicate names', () => {
    const variants = Array.from({ length: 8 }, (_, index) => ({
      id: 'theme-' + index, name: 'Theme ' + index, preset: 'atelier' as const,
      accent: 'forest' as const, brand: DEFAULT_STOREFRONT_THEME.brand
    }));
    const full = { ...DEFAULT_STOREFRONT_THEME, savedThemes: variants };
    expect(saveStorefrontThemeVariant(full, 'Ninth', 'theme-9')).toBe(full);
    expect(saveStorefrontThemeVariant(full, 'Theme 0', 'theme-10')).toBe(full);
  });

  it('validates page and section composition settings and safe video embeds', () => {
    const styledPage = { ...DEFAULT_STOREFRONT_THEME.pages[0], background: 'warm', contentWidth: 'narrow' };
    expect(parseStorefrontPages([styledPage])?.[0]).toMatchObject({ background: 'warm', contentWidth: 'narrow' });
    const styledSections = DEFAULT_STOREFRONT_THEME.sections.map((section) => section.type === 'hero'
      ? { ...section, layout: 'split', spacing: 'spacious' }
      : section);
    expect(parseStorefrontSections(styledSections)?.[0]).toMatchObject({ layout: 'split', spacing: 'spacious' });
    const withSpacing = styledSections.map((section) => section.type === 'hero'
      ? { ...section, marginTop: 24, marginBottom: 32, paddingTop: 40, paddingBottom: 44 }
      : section);
    expect(parseStorefrontSections(withSpacing)?.[0]).toMatchObject({ marginTop: 24, marginBottom: 32, paddingTop: 40, paddingBottom: 44 });
    expect(parseStorefrontSections(withSpacing.map((section) => section.type === 'hero' ? { ...section, paddingTop: 121 } : section))).toBeNull();
    expect(normalizeStorefrontVideoUrl('https://youtu.be/dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(normalizeStorefrontVideoUrl('https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(normalizeStorefrontVideoUrl('javascript:alert(1)')).toBeNull();
  });


  it('collects every unique uploaded image referenced by a storefront theme', () => {
    const logoAssetId = '12345678-1234-4234-8234-123456789a01';
    const sectionAssetId = '12345678-1234-4234-8234-123456789a02';
    const galleryAssetId = '12345678-1234-4234-8234-123456789a03';
    const theme = {
      ...DEFAULT_STOREFRONT_THEME,
      brand: { ...DEFAULT_STOREFRONT_THEME.brand, logoAssetId },
      sections: DEFAULT_STOREFRONT_THEME.sections.map((section) => section.type === 'hero'
        ? { ...section, imageAssetId: sectionAssetId }
        : section.type === 'featured_products'
          ? { ...section, galleryAssetIds: [galleryAssetId, sectionAssetId] }
          : section)
    };

    expect(getStorefrontThemeAssetIds(theme)).toEqual([logoAssetId, sectionAssetId, galleryAssetId]);
    expect(storefrontThemeReferencesAsset(theme, galleryAssetId)).toBe(true);
    expect(storefrontThemeReferencesAsset(theme, '12345678-1234-4234-8234-123456789abd')).toBe(false);
  });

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

  it('normalises older themes with default brand controls and page templates', () => {
    const oldTheme = {
      preset: 'studio', accent: 'ocean', heroTitle: 'A considered collection',
      heroSubtitle: 'Products and details for everyday life.', showCategories: true,
      sections: DEFAULT_STOREFRONT_THEME.sections
    };
    const parsed = parseStorefrontTheme(oldTheme);
    expect(parsed?.brand).toEqual(DEFAULT_STOREFRONT_THEME.brand);
    expect(parsed?.pages).toEqual(DEFAULT_STOREFRONT_THEME.pages);
  });

  it('accepts valid image asset IDs and rejects malformed image references', () => {
    const validId = '12345678-1234-4234-8234-123456789abc';
    const valid = DEFAULT_STOREFRONT_THEME.sections.map((section) => section.type === 'hero'
      ? { ...section, imageAssetId: validId, imageAlt: 'Store hero' }
      : section);
    expect(parseStorefrontSections(valid)?.find((section) => section.type === 'hero')?.imageAssetId).toBe(validId);

    const invalid = valid.map((section) => section.type === 'hero'
      ? { ...section, imageAssetId: '../private/key' }
      : section);
    expect(parseStorefrontSections(invalid)).toBeNull();
  });

  it('validates page slugs, templates and duplicate page IDs', () => {
    const valid = parseStorefrontPages([{ id: 'page-about', slug: 'about-us', title: 'About us',
      body: 'Our story and business information.', template: 'story', enabled: true, blocks: [] }]);
    expect(valid?.[0].slug).toBe('about-us');
    expect(parseStorefrontPages([{ id: 'bad', slug: '../admin', title: 'Unsafe',
      body: '', template: 'story', enabled: true, blocks: [] }])).toBeNull();
    expect(parseStorefrontPages([
      { id: 'same', slug: 'about', title: 'About', body: '', template: 'story', enabled: true, blocks: [] },
      { id: 'same', slug: 'contact', title: 'Contact', body: '', template: 'contact', enabled: true, blocks: [] }
    ])).toBeNull();
  });

  it('stores bounded design revisions and restores one as a draft without publishing', () => {
    const original = { ...DEFAULT_STOREFRONT_THEME, heroTitle: 'Published original design' };
    const firstDraft = { ...DEFAULT_STOREFRONT_THEME, heroTitle: 'First draft design' };
    const savedSettings = saveStorefrontThemeSettings(
      { storefronts: { 'store-a': original } }, 'store-a', firstDraft, 'revision-1', '2026-12-17T10:00:00.000Z'
    );
    expect(getStorefrontThemeRevisions(savedSettings, 'store-a')).toHaveLength(1);
    expect(getStorefrontThemeRevisions(savedSettings, 'store-a')[0].theme.heroTitle).toBe(original.heroTitle);

    const restored = restoreStorefrontThemeRevisionSettings(
      savedSettings, 'store-a', 'revision-1', 'revision-2', '2026-12-17T11:00:00.000Z'
    );
    expect(restored).not.toBeNull();
    expect(getStorefrontThemeRevisions(restored, 'store-a')).toHaveLength(2);
    expect(getStorefrontDraftTheme(restored, 'store-a').heroTitle).toBe(original.heroTitle);
    expect(getStorefrontTheme(restored, 'store-a').heroTitle).toBe(original.heroTitle);
  });

  it('restores the newest saved revision with custom page visibility intact', () => {
    const storyPage = {
      id: 'page-story',
      slug: 'our-story',
      title: 'Our story',
      body: 'About this business.',
      template: 'story' as const,
      enabled: true,
      blocks: []
    };
    const firstDraft = {
      ...DEFAULT_STOREFRONT_THEME,
      pages: [...DEFAULT_STOREFRONT_THEME.pages, storyPage]
    };
    const firstSave = saveStorefrontThemeSettings(
      { storefronts: { 'store-a': DEFAULT_STOREFRONT_THEME } },
      'store-a',
      firstDraft,
      'revision-story-1',
      '2026-12-17T10:00:00.000Z'
    );
    const secondDraft = {
      ...firstDraft,
      brand: { ...firstDraft.brand, background: 'warm' as const }
    };
    const secondSave = saveStorefrontThemeSettings(
      firstSave,
      'store-a',
      secondDraft,
      'revision-story-2',
      '2026-12-17T11:00:00.000Z'
    );
    const newestRevision = getStorefrontThemeRevisions(secondSave, 'store-a')[0];
    expect(newestRevision.theme.pages.find((page) => page.slug === 'our-story')?.enabled).toBe(true);

    const restored = restoreStorefrontThemeRevisionSettings(
      secondSave,
      'store-a',
      newestRevision.id,
      'revision-story-3',
      '2026-12-17T12:00:00.000Z'
    );
    expect(getStorefrontDraftTheme(restored, 'store-a').pages.find((page) => page.slug === 'our-story')?.enabled).toBe(true);
  });

  it('caps each store history at twenty versions and keeps other stores isolated', () => {
    let settings: unknown = { storefronts: { 'store-a': DEFAULT_STOREFRONT_THEME, 'store-b': DEFAULT_STOREFRONT_THEME } };
    for (let index = 1; index <= 24; index += 1) {
      settings = saveStorefrontThemeSettings(
        settings,
        'store-a',
        { ...DEFAULT_STOREFRONT_THEME, heroTitle: 'Draft version number ' + index },
        'history-' + index,
        '2026-12-17T10:00:' + String(index).padStart(2, '0') + '.000Z'
      );
    }
    expect(getStorefrontThemeRevisions(settings, 'store-a')).toHaveLength(20);
    expect(getStorefrontThemeRevisions(settings, 'store-a')[0].id).toBe('history-24');
    expect(getStorefrontThemeRevisions(settings, 'store-b')).toHaveLength(0);
  });

  it('rejects missing revision IDs without modifying the published storefront', () => {
    const published = { ...DEFAULT_STOREFRONT_THEME, heroTitle: 'Customer-facing version' };
    const settings = { storefronts: { 'store-a': published }, storefrontDrafts: {} };
    expect(restoreStorefrontThemeRevisionSettings(
      settings, 'store-a', 'not-found', 'new-revision', '2026-12-17T12:00:00.000Z'
    )).toBeNull();
    expect(getStorefrontTheme(settings, 'store-a').heroTitle).toBe('Customer-facing version');
  });

  it('returns raw concurrency state for the selected store without leaking other storefronts', () => {
    const publishedA = { ...DEFAULT_STOREFRONT_THEME, heroTitle: 'Tenant A live' };
    const draftA = { ...DEFAULT_STOREFRONT_THEME, heroTitle: 'Tenant A draft' };
    const publishedB = { ...DEFAULT_STOREFRONT_THEME, heroTitle: 'Tenant B live' };
    const historyA = [{ id: 'a-revision', label: 'A named release', createdAt: '2026-12-21T10:00:00.000Z', theme: draftA }];
    const settings = {
      storefronts: { 'store-a': publishedA, 'store-b': publishedB },
      storefrontDrafts: { 'store-a': draftA },
      storefrontThemeHistory: { 'store-a': historyA, 'store-b': [] }
    };

    expect(getStorefrontThemeConcurrencyState(settings, 'store-a')).toEqual({
      published: publishedA,
      draft: draftA,
      history: historyA
    });
    expect(getStorefrontThemeConcurrencyState(settings, 'store-b')).toEqual({
      published: publishedB,
      draft: null,
      history: []
    });
    expect(getStorefrontThemeConcurrencyState({}, 'store-a')).toEqual({
      published: null,
      draft: null,
      history: []
    });
  });

  it('creates bounded user-named revisions while preserving prior revisions', () => {
    const first = { ...DEFAULT_STOREFRONT_THEME, heroTitle: 'First named snapshot' };
    const second = { ...DEFAULT_STOREFRONT_THEME, heroTitle: 'Second named snapshot' };
    const initial = createStorefrontThemeRevisionSettings(
      { storefrontThemeHistory: { 'store-a': [] } },
      'store-a', first, 'named-1', '2026-12-21T10:00:00.000Z', 'Spring launch'
    );
    const next = createStorefrontThemeRevisionSettings(
      initial,
      'store-a', second, 'named-2', '2026-12-21T11:00:00.000Z', 'Holiday campaign'
    );
    expect(getStorefrontThemeRevisions(next, 'store-a').map(item => item.label))
      .toEqual(['Holiday campaign', 'Spring launch']);
    expect(getStorefrontThemeRevisions(next, 'store-a')[0].theme.heroTitle).toBe('Second named snapshot');
    expect(createStorefrontThemeRevisionSettings(next, 'store-a', second, 'named-3', '2026-12-21T12:00:00.000Z', '   '))
      .toEqual(next);
    expect(getStorefrontThemeRevisions(next, 'store-b')).toHaveLength(0);
  });

  it('summarizes meaningful publication changes without claiming unchanged areas changed', () => {
    const next = {
      ...DEFAULT_STOREFRONT_THEME,
      heroTitle: 'A new homepage',
      accent: 'ocean' as const,
      pages: [...DEFAULT_STOREFRONT_THEME.pages, {
        id: 'page-new', slug: 'our-story', title: 'Our story', body: 'Our story',
        template: 'story' as const, enabled: true, blocks: []
      }],
      seo: { ...DEFAULT_STOREFRONT_THEME.seo, title: 'Northstar official store' }
    };
    const summary = summarizeStorefrontThemeChanges(DEFAULT_STOREFRONT_THEME, next);
    expect(summary).toContain('Theme style or colour palette changed');
    expect(summary).toContain('Homepage headline or description changed');
    expect(summary).toContain('Store pages or page visibility changed');
    expect(summary).toContain('SEO and social sharing settings changed');
    expect(summary).not.toContain('URL redirects changed');
    expect(summary.length).toBeLessThanOrEqual(30);
    expect(summarizeStorefrontThemeChanges(next, next)).toEqual([]);
  });

  it('provides eight specialist merchant starter templates with distinct, safe storefront structures', () => {
    expect(STOREFRONT_STARTER_TEMPLATES.map((item) => item.id)).toEqual([
      'everyday-retail', 'fashion-lifestyle', 'food-grocery', 'beauty-skincare',
      'electronics-gadgets', 'home-living', 'jewellery-accessories', 'books-stationery'
    ]);
    expect(new Set(STOREFRONT_STARTER_TEMPLATES.map((item) => item.preset)).size).toBeGreaterThanOrEqual(5);
    for (const template of STOREFRONT_STARTER_TEMPLATES) {
      expect(template.description.length).toBeGreaterThan(35);
      expect(template.setupNote.length).toBeGreaterThan(35);
      expect(template.pages.map((page) => page.slug)).toEqual(['about', 'contact', 'shipping', 'returns', 'faq']);
      expect(template.pages.every((page) => page.enabled === false)).toBe(true);
      expect(template.sections.length).toBeGreaterThanOrEqual(6);
      expect(template.sections.length).toBeLessThanOrEqual(12);
      expect(new Set(template.sections.map((section) => section.id)).size).toBe(template.sections.length);
      expect(template.sections.some((section) => section.type === 'hero' && section.enabled)).toBe(true);
      expect(template.sections.some((section) => section.type === 'featured_products' && section.enabled)).toBe(true);
      expect(template.sections.some((section) => section.type === 'category_list' && section.enabled)).toBe(true);
      expect(template.sections.some((section) => section.type === 'benefits' && section.enabled)).toBe(true);
      expect(template.sections.some((section) => section.type === 'footer' && section.enabled)).toBe(true);
      expect(JSON.stringify(template)).not.toMatch(/\b(?:₦|NGN\s*\d|\$\d|5-star|five-star|guaranteed delivery|free delivery|10,000 customers)\b/i);
    }
  });

  it('applies a complete starter layout without changing business records or other store-specific settings', () => {
    const theme = {
      ...DEFAULT_STOREFRONT_THEME,
      seo: { ...DEFAULT_STOREFRONT_THEME.seo, title: 'Existing store SEO title' },
      redirects: [{ id: 'old-landing', from: '/old-landing', to: '/about', permanent: true }],
      savedThemes: [{
        id: 'saved-brand',
        name: 'Saved brand styling',
        preset: 'luxe' as const,
        accent: 'plum' as const,
        brand: { ...DEFAULT_STOREFRONT_THEME.brand, headingFont: 'serif' as const }
      }]
    };
    for (const template of STOREFRONT_STARTER_TEMPLATES) {
      const applied = applyStorefrontStarterTemplate(theme, template.id);
      expect(applied.starterTemplateId).toBe(template.id);
      expect(applied.heroTitle).toBe(template.heroTitle);
      expect(applied.pages.find((page) => page.slug === 'shipping')?.enabled).toBe(false);
      expect(applied.pages.find((page) => page.slug === 'returns')?.enabled).toBe(false);
      expect(parseStorefrontTheme(applied)?.starterTemplateId).toBe(template.id);
    }
    const next = applyStorefrontStarterTemplate(theme, 'food-grocery');
    expect(next.seo).toEqual(theme.seo);
    expect(next.redirects).toEqual(theme.redirects);
    expect(next.savedThemes).toEqual(theme.savedThemes);
    expect(theme.pages).toEqual(DEFAULT_STOREFRONT_THEME.pages);
  });

  it('rejects malformed or unsafe theme values', () => {
    expect(parseStorefrontThemeJson('{"preset":"unknown"}')).toBeNull();
    expect(parseStorefrontTheme({ ...DEFAULT_STOREFRONT_THEME, starterTemplateId: 'unknown-template' })).toBeNull();
    expect(parseStorefrontThemeJson('not-json')).toBeNull();
    expect(parseStorefrontThemeJson(JSON.stringify({
      ...DEFAULT_STOREFRONT_THEME,
      accent: 'url(javascript:alert(1))'
    }))).toBeNull();

    const previewImageUrl = STOREFRONT_STARTER_TEMPLATE_VISUALS['everyday-retail'].imageUrl;
    expect(parseStorefrontTheme({
      ...DEFAULT_STOREFRONT_THEME,
      seo: { ...DEFAULT_STOREFRONT_THEME.seo, openGraphImageUrl: previewImageUrl }
    })).toBeNull();
    expect(parseStorefrontTheme({
      ...DEFAULT_STOREFRONT_THEME,
      pages: DEFAULT_STOREFRONT_THEME.pages.map((page, index) => index === 0
        ? { ...page, openGraphImageUrl: previewImageUrl }
        : page)
    })).toBeNull();
  });
  it('validates SEO metadata, indexing settings and safe store redirects', () => {
    const theme = {
      ...DEFAULT_STOREFRONT_THEME,
      seo: {
        title: 'Northstar store',
        description: 'Thoughtful products for everyday life.',
        canonicalUrl: 'https://shop.example.test/',
        openGraphImageUrl: 'https://cdn.example.test/social.jpg',
        indexingEnabled: false
      },
      redirects: [{ id: 'redirect-old', from: '/old-page', to: '/about', permanent: true }],
      pages: [{
        ...DEFAULT_STOREFRONT_THEME.pages[0],
        seoTitle: 'Meet Northstar',
        seoDescription: 'Our story and values.',
        canonicalUrl: 'https://shop.example.test/our-story',
        openGraphImageUrl: 'https://cdn.example.test/story.jpg',
        indexingEnabled: true
      }]
    };
    const parsed = parseStorefrontTheme(theme);
    expect(parsed?.seo.indexingEnabled).toBe(false);
    expect(parsed?.redirects[0]).toMatchObject({ from: '/old-page', to: '/about', permanent: true });
    expect(parsed?.pages[0]).toMatchObject({ seoTitle: 'Meet Northstar', indexingEnabled: true });

    expect(parseStorefrontTheme({ ...theme, seo: { ...theme.seo, canonicalUrl: 'javascript:alert(1)' } })).toBeNull();
    expect(parseStorefrontTheme({ ...theme, redirects: [{ id: 'bad', from: '//evil.test', to: '/about', permanent: true }] })).toBeNull();
    expect(parseStorefrontTheme({ ...theme, redirects: [{ id: 'bad', from: '/old-page', to: '/old-page', permanent: true }] })).toBeNull();
  });

  it('rejects redirect cycles that could trap storefront visitors', () => {
    const theme = {
      ...DEFAULT_STOREFRONT_THEME,
      redirects: [
        { id: 'redirect-a', from: '/old-a', to: '/old-b', permanent: true },
        { id: 'redirect-b', from: '/old-b', to: '/old-a', permanent: true }
      ]
    };
    expect(parseStorefrontTheme(theme)).toBeNull();
  });

});