export type StorefrontThemePreset = 'atelier' | 'studio' | 'market';

export const STOREFRONT_ACCENTS = {
  forest: '#1d6548',
  ocean: '#245b78',
  clay: '#a94f35',
  plum: '#70456f',
  ink: '#252b35'
} as const;

export type StorefrontAccent = keyof typeof STOREFRONT_ACCENTS;
export type StorefrontSectionType = 'hero' | 'featured_products' | 'category_list' | 'promo_banner' | 'benefits' | 'faq' | 'footer';
export type StorefrontBlockType = 'text' | 'button' | 'badge';
export type StorefrontPageTemplate = 'story' | 'contact' | 'faq' | 'policy';
export type StorefrontFont = 'sans' | 'serif' | 'rounded';
export type StorefrontButtonStyle = 'solid' | 'outline' | 'pill';
export type StorefrontContentWidth = 'standard' | 'wide' | 'narrow';
export type StorefrontBackground = 'white' | 'paper' | 'warm' | 'cool';

export type StorefrontBrand = {
  logoAssetId: string | null;
  headingFont: StorefrontFont;
  bodyFont: StorefrontFont;
  buttonStyle: StorefrontButtonStyle;
  contentWidth: StorefrontContentWidth;
  background: StorefrontBackground;
};

export type StorefrontPage = {
  id: string;
  slug: string;
  title: string;
  body: string;
  template: StorefrontPageTemplate;
  enabled: boolean;
  blocks: StorefrontBlock[];
};

export type StorefrontThemeRevision = {
  id: string;
  createdAt: string;
  label: string;
  theme: StorefrontTheme;
};

export type StorefrontBlock = {
  id: string;
  type: StorefrontBlockType;
  content: string;
  href?: string;
};

export type StorefrontSection = {
  id: string;
  type: StorefrontSectionType;
  enabled: boolean;
  title: string;
  body: string;
  buttonLabel: string;
  blocks: StorefrontBlock[];
  imageAssetId?: string | null;
  imageAlt?: string;
};

export type StorefrontTheme = {
  preset: StorefrontThemePreset;
  accent: StorefrontAccent;
  heroTitle: string;
  heroSubtitle: string;
  showCategories: boolean;
  brand: StorefrontBrand;
  pages: StorefrontPage[];
  sections: StorefrontSection[];
};

export const DEFAULT_STOREFRONT_SECTIONS: StorefrontSection[] = [
  { id: 'hero-main', type: 'hero', enabled: true, title: 'Thoughtful finds. Easy ordering.', body: 'Discover the collection, choose what you love and check out securely.', buttonLabel: 'Explore the catalogue', blocks: [] },
  { id: 'category-list', type: 'category_list', enabled: true, title: 'Shop by category', body: 'Find what you are looking for.', buttonLabel: '', blocks: [] },
  { id: 'featured-products', type: 'featured_products', enabled: true, title: 'Available products', body: 'Explore products selected by this store.', buttonLabel: '', blocks: [] },
  { id: 'promo-banner', type: 'promo_banner', enabled: false, title: 'A little something for you', body: 'Discover the latest arrivals from our store.', buttonLabel: 'Explore products', blocks: [] },
  { id: 'benefits-strip', type: 'benefits', enabled: true, title: 'Shopping made simple', body: 'Local support and convenient Nigerian delivery.', buttonLabel: '', blocks: [
    { id: 'benefit-one', type: 'badge', content: 'Secure checkout' },
    { id: 'benefit-two', type: 'badge', content: 'Local delivery' },
    { id: 'benefit-three', type: 'badge', content: 'Helpful support' }
  ] },
  { id: 'faq-main', type: 'faq', enabled: false, title: 'Frequently asked questions', body: 'A few things customers often ask.', buttonLabel: '', blocks: [
    { id: 'faq-one', type: 'text', content: 'How do I place an order? Add products to your cart and follow the checkout steps.' },
    { id: 'faq-two', type: 'text', content: 'Which payment methods are available? Choose a supported payment option at checkout.' }
  ] },
  { id: 'footer-main', type: 'footer', enabled: true, title: 'Thank you for shopping with us.', body: 'We appreciate your support.', buttonLabel: '', blocks: [] }
];

export const DEFAULT_STOREFRONT_THEME: StorefrontTheme = {
  preset: 'atelier',
  accent: 'forest',
  heroTitle: 'Thoughtful finds. Easy ordering.',
  heroSubtitle: 'Discover the collection, choose what you love and check out securely.',
  showCategories: true,
  brand: { logoAssetId: null, headingFont: 'sans', bodyFont: 'sans', buttonStyle: 'solid', contentWidth: 'standard', background: 'white' },
  pages: [
    { id: 'page-about', slug: 'about', title: 'About us', body: 'Tell customers about your business, your story and what makes your products special.', template: 'story', enabled: false, blocks: [] },
    { id: 'page-contact', slug: 'contact', title: 'Contact us', body: 'Share the best way for customers to reach your team.', template: 'contact', enabled: false, blocks: [] },
    { id: 'page-shipping', slug: 'shipping', title: 'Shipping information', body: 'Explain delivery areas, dispatch timelines and how customers can track an order.', template: 'policy', enabled: false, blocks: [] },
    { id: 'page-returns', slug: 'returns', title: 'Returns and refunds', body: 'Explain your returns, exchanges and refund policy clearly.', template: 'policy', enabled: false, blocks: [] },
    { id: 'page-faq', slug: 'faq', title: 'Frequently asked questions', body: 'Answer common questions about products, ordering and delivery.', template: 'faq', enabled: false, blocks: [] }
  ],
  sections: DEFAULT_STOREFRONT_SECTIONS
};

type JsonRecord = Record<string, unknown>;

const SECTION_TYPES: StorefrontSectionType[] = [
  'hero', 'featured_products', 'category_list', 'promo_banner', 'benefits', 'faq', 'footer'
];
const BLOCK_TYPES: StorefrontBlockType[] = ['text', 'button', 'badge'];

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizeStorefrontHref(value: string): string | null {
  const href = value.trim();
  if (!href || href.length > 500 || /[\\s"'<>]/.test(href)) return null;
  if (/^#[A-Za-z0-9_-]{1,80}$/.test(href)) return href;
  if (href.startsWith('/') && !href.startsWith('//') && !href.includes('\\')) return href;
  try {
    const url = new URL(href);
    if (url.protocol === 'https:' && !url.username && !url.password) return href;
  } catch {
    return null;
  }
  return null;
}

function boundedString(value: unknown, min: number, max: number): value is string {
  return typeof value === 'string' && value.trim().length >= min && value.trim().length <= max;
}

const PAGE_TEMPLATES: StorefrontPageTemplate[] = ['story', 'contact', 'faq', 'policy'];
const FONT_OPTIONS: StorefrontFont[] = ['sans', 'serif', 'rounded'];
const BUTTON_STYLES: StorefrontButtonStyle[] = ['solid', 'outline', 'pill'];
const CONTENT_WIDTHS: StorefrontContentWidth[] = ['standard', 'wide', 'narrow'];
const BACKGROUNDS: StorefrontBackground[] = ['white', 'paper', 'warm', 'cool'];
const ASSET_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseBrand(value: unknown): StorefrontBrand | null {
  if (value === undefined) return DEFAULT_STOREFRONT_THEME.brand;
  if (!isRecord(value)) return null;
  const logoAssetId = value.logoAssetId === null || value.logoAssetId === undefined
    ? null
    : typeof value.logoAssetId === 'string' && ASSET_ID.test(value.logoAssetId) ? value.logoAssetId : undefined;
  if (logoAssetId === undefined
    || !FONT_OPTIONS.includes(value.headingFont as StorefrontFont)
    || !FONT_OPTIONS.includes(value.bodyFont as StorefrontFont)
    || !BUTTON_STYLES.includes(value.buttonStyle as StorefrontButtonStyle)
    || !CONTENT_WIDTHS.includes(value.contentWidth as StorefrontContentWidth)
    || !BACKGROUNDS.includes(value.background as StorefrontBackground)) return null;
  return {
    logoAssetId,
    headingFont: value.headingFont as StorefrontFont,
    bodyFont: value.bodyFont as StorefrontFont,
    buttonStyle: value.buttonStyle as StorefrontButtonStyle,
    contentWidth: value.contentWidth as StorefrontContentWidth,
    background: value.background as StorefrontBackground
  };
}

export function parseStorefrontPages(value: unknown): StorefrontPage[] | null {
  if (!Array.isArray(value) || value.length > 20) return null;
  const ids = new Set<string>();
  const slugs = new Set<string>();
  const pages: StorefrontPage[] = [];
  for (const entry of value) {
    if (!isRecord(entry)
      || typeof entry.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(entry.id) || ids.has(entry.id)
      || typeof entry.slug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.slug) || entry.slug.length > 48 || entry.slug === 'home' || slugs.has(entry.slug)
      || !boundedString(entry.title, 1, 90)
      || typeof entry.body !== 'string' || entry.body.trim().length > 3000
      || !PAGE_TEMPLATES.includes(entry.template as StorefrontPageTemplate)
      || typeof entry.enabled !== 'boolean'
      || !Array.isArray(entry.blocks) || entry.blocks.length > 12) return null;
    const blocks: StorefrontBlock[] = [];
    const blockIds = new Set<string>();
    for (const block of entry.blocks) {
      if (!isRecord(block) || typeof block.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(block.id)
        || blockIds.has(block.id) || !BLOCK_TYPES.includes(block.type as StorefrontBlockType)
        || !boundedString(block.content, 1, 1000)) return null;
      const href = block.type === 'button'
        ? normalizeStorefrontHref(typeof block.href === 'string' ? block.href : '#catalogue')
        : null;
      if (block.type === 'button' && !href) return null;
      blockIds.add(block.id);
      blocks.push({ id: block.id, type: block.type as StorefrontBlockType, content: block.content.trim(), ...(href ? { href } : {}) });
    }
    ids.add(entry.id);
    slugs.add(entry.slug);
    pages.push({
      id: entry.id, slug: entry.slug, title: entry.title.trim(), body: entry.body.trim(),
      template: entry.template as StorefrontPageTemplate, enabled: entry.enabled, blocks
    });
  }
  return pages;
}

export function parseStorefrontSections(value: unknown): StorefrontSection[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 12) return null;
  const sectionIds = new Set<string>();
  const parsed: StorefrontSection[] = [];

  for (const entry of value) {
    if (!isRecord(entry)
      || typeof entry.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(entry.id)
      || sectionIds.has(entry.id)
      || !SECTION_TYPES.includes(entry.type as StorefrontSectionType)
      || typeof entry.enabled !== 'boolean'
      || !boundedString(entry.title, 1, 90)
      || typeof entry.body !== 'string' || entry.body.trim().length > 300
      || typeof entry.buttonLabel !== 'string' || entry.buttonLabel.trim().length > 40
      || !Array.isArray(entry.blocks) || entry.blocks.length > 8
      || (entry.imageAssetId !== undefined && entry.imageAssetId !== null && (typeof entry.imageAssetId !== 'string' || !ASSET_ID.test(entry.imageAssetId)))
      || (entry.imageAlt !== undefined && typeof entry.imageAlt !== 'string')) return null;

    sectionIds.add(entry.id);
    const blockIds = new Set<string>();
    const blocks: StorefrontBlock[] = [];

    for (const block of entry.blocks) {
      if (!isRecord(block)
        || typeof block.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(block.id)
        || blockIds.has(block.id)
        || !BLOCK_TYPES.includes(block.type as StorefrontBlockType)
        || !boundedString(block.content, 1, 250)) return null;
      const href = block.type === 'button'
        ? normalizeStorefrontHref(typeof block.href === 'string' ? block.href : '#catalogue')
        : null;
      if (block.type === 'button' && !href) return null;
      blockIds.add(block.id);
      blocks.push({
        id: block.id,
        type: block.type as StorefrontBlockType,
        content: block.content.trim(),
        ...(href ? { href } : {})
      });
    }

    parsed.push({
      id: entry.id,
      type: entry.type as StorefrontSectionType,
      enabled: entry.enabled,
      title: entry.title.trim(),
      body: entry.body.trim(),
      buttonLabel: entry.buttonLabel.trim(),
      blocks,
      imageAssetId: entry.imageAssetId === null || entry.imageAssetId === undefined
        ? null
        : typeof entry.imageAssetId === 'string' && ASSET_ID.test(entry.imageAssetId) ? entry.imageAssetId : null,
      imageAlt: typeof entry.imageAlt === 'string' ? entry.imageAlt.trim().slice(0, 160) : ''
    });
  }

  if (!parsed.some((section) => section.type === 'featured_products' && section.enabled)) return null;
  return parsed;
}

export function createStorefrontSection(type: StorefrontSectionType, id: string): StorefrontSection {
  const defaults: Record<StorefrontSectionType, Omit<StorefrontSection, 'id'>> = {
    hero: { type: 'hero', enabled: true, title: 'Your store, your style', body: 'Introduce your business to customers.', buttonLabel: 'Explore products', blocks: [] },
    featured_products: { type: 'featured_products', enabled: true, title: 'Featured products', body: 'Explore our collection.', buttonLabel: '', blocks: [] },
    category_list: { type: 'category_list', enabled: true, title: 'Shop by category', body: 'Browse the collection.', buttonLabel: '', blocks: [] },
    promo_banner: { type: 'promo_banner', enabled: true, title: 'A special offer', body: 'Discover something new today.', buttonLabel: 'Shop now', blocks: [] },
    benefits: { type: 'benefits', enabled: true, title: 'Why shop with us', body: 'A better way to shop locally.', buttonLabel: '', blocks: [
      { id: id + '-benefit-1', type: 'badge', content: 'Secure checkout' },
      { id: id + '-benefit-2', type: 'badge', content: 'Local delivery' }
    ] },
    faq: { type: 'faq', enabled: true, title: 'Questions and answers', body: 'Helpful information for shoppers.', buttonLabel: '', blocks: [
      { id: id + '-faq-1', type: 'text', content: 'How do I order? Add products to your cart and continue to checkout.' }
    ] },
    footer: { type: 'footer', enabled: true, title: 'Thank you for visiting', body: 'We appreciate your business.', buttonLabel: '', blocks: [] }
  };
  return { id, ...defaults[type] };
}

export function moveStorefrontSection(sections: StorefrontSection[], from: number, to: number): StorefrontSection[] {
  if (from < 0 || to < 0 || from >= sections.length || to >= sections.length || from === to) return sections;
  const next = [...sections];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export function parseStorefrontTheme(value: unknown): StorefrontTheme | null {
  if (!isRecord(value)) return null;
  const preset = value.preset;
  const accent = value.accent;
  const heroTitle = typeof value.heroTitle === 'string' ? value.heroTitle.trim() : '';
  const heroSubtitle = typeof value.heroSubtitle === 'string' ? value.heroSubtitle.trim() : '';
  const sections = value.sections === undefined
    ? parseStorefrontSections(DEFAULT_STOREFRONT_SECTIONS.map((section) => section.type === 'hero'
        ? { ...section, title: heroTitle, body: heroSubtitle }
        : section))
    : parseStorefrontSections(value.sections);
  const brand = parseBrand(value.brand);
  const pages = value.pages === undefined ? DEFAULT_STOREFRONT_THEME.pages : parseStorefrontPages(value.pages);

  if (preset !== 'atelier' && preset !== 'studio' && preset !== 'market') return null;
  if (typeof accent !== 'string' || !Object.prototype.hasOwnProperty.call(STOREFRONT_ACCENTS, accent)) return null;
  if (heroTitle.length < 4 || heroTitle.length > 90 || heroSubtitle.length < 10 || heroSubtitle.length > 220) return null;
  if (typeof value.showCategories !== 'boolean' || !sections || !brand || !pages) return null;

  return { preset, accent: accent as StorefrontAccent, heroTitle, heroSubtitle, showCategories: value.showCategories, brand, pages, sections };
}

export function parseStorefrontThemeJson(value: string): StorefrontTheme | null {
  if (value.length > 200000) return null;
  try {
    return parseStorefrontTheme(JSON.parse(value));
  } catch {
    return null;
  }
}

export function getStorefrontTheme(settings: unknown, storeId: string): StorefrontTheme {
  if (!isRecord(settings) || !isRecord(settings.storefronts)) return DEFAULT_STOREFRONT_THEME;
  return parseStorefrontTheme(settings.storefronts[storeId]) ?? DEFAULT_STOREFRONT_THEME;
}

export function getStorefrontDraftTheme(settings: unknown, storeId: string): StorefrontTheme {
  if (isRecord(settings) && isRecord(settings.storefrontDrafts)) {
    const draft = parseStorefrontTheme(settings.storefrontDrafts[storeId]);
    if (draft) return draft;
  }
  return getStorefrontTheme(settings, storeId);
}

export function hasStorefrontThemeDraft(settings: unknown, storeId: string): boolean {
  return isRecord(settings)
    && isRecord(settings.storefrontDrafts)
    && parseStorefrontTheme(settings.storefrontDrafts[storeId]) !== null;
}


export function getStorefrontThemeRevisions(settings: unknown, storeId: string): StorefrontThemeRevision[] {
  if (!isRecord(settings) || !isRecord(settings.storefrontThemeHistory)) return [];
  const value = settings.storefrontThemeHistory[storeId];
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.createdAt !== 'string'
      || typeof entry.label !== 'string') return [];
    const theme = parseStorefrontTheme(entry.theme);
    return theme ? [{ id: entry.id, createdAt: entry.createdAt, label: entry.label.slice(0, 80), theme }] : [];
  }).slice(0, 20);
}

function appendStorefrontRevision(
  settings: JsonRecord,
  storeId: string,
  theme: StorefrontTheme | null,
  id: string,
  createdAt: string,
  label: string
): JsonRecord {
  if (!theme) return settings;
  const history: JsonRecord = isRecord(settings.storefrontThemeHistory) ? { ...settings.storefrontThemeHistory } : {};
  const existing = getStorefrontThemeRevisions(settings, storeId);
  const revision: StorefrontThemeRevision = { id, createdAt, label: label.slice(0, 80), theme };
  history[storeId] = [revision, ...existing.filter((item) => item.id !== id)].slice(0, 20);
  return { ...settings, storefrontThemeHistory: history };
}

export function saveStorefrontThemeSettings(
  currentSettings: unknown, storeId: string, theme: StorefrontTheme, revisionId: string, createdAt: string
): JsonRecord {
  let settings: JsonRecord = isRecord(currentSettings) ? { ...currentSettings } : {};
  const drafts = isRecord(settings.storefrontDrafts) ? settings.storefrontDrafts : {};
  const storefronts = isRecord(settings.storefronts) ? settings.storefronts : {};
  const previous = parseStorefrontTheme(drafts[storeId]) ?? parseStorefrontTheme(storefronts[storeId]) ?? DEFAULT_STOREFRONT_THEME;
  settings = appendStorefrontRevision(settings, storeId, previous, revisionId, createdAt, 'Before save');
  const nextDrafts: JsonRecord = isRecord(settings.storefrontDrafts) ? { ...settings.storefrontDrafts } : {};
  return { ...settings, storefrontDrafts: { ...nextDrafts, [storeId]: theme } };
}

export function restoreStorefrontThemeRevisionSettings(
  currentSettings: unknown, storeId: string, revisionId: string, newRevisionId: string, createdAt: string
): JsonRecord | null {
  const revisions = getStorefrontThemeRevisions(currentSettings, storeId);
  const selected = revisions.find((revision) => revision.id === revisionId);
  if (!selected) return null;
  let settings: JsonRecord = isRecord(currentSettings) ? { ...currentSettings } : {};
  const drafts = isRecord(settings.storefrontDrafts) ? settings.storefrontDrafts : {};
  const currentDraft = parseStorefrontTheme(drafts[storeId]) ?? (isRecord(settings.storefronts) ? parseStorefrontTheme(settings.storefronts[storeId]) : null);
  settings = appendStorefrontRevision(settings, storeId, currentDraft, newRevisionId, createdAt, 'Before restore');
  const nextDrafts: JsonRecord = isRecord(settings.storefrontDrafts) ? { ...settings.storefrontDrafts } : {};
  return { ...settings, storefrontDrafts: { ...nextDrafts, [storeId]: selected.theme } };
}

export function updateStorefrontThemeSettings(
  currentSettings: unknown,
  storeId: string,
  theme: StorefrontTheme
): JsonRecord {
  const settings: JsonRecord = isRecord(currentSettings) ? { ...currentSettings } : {};
  const drafts: JsonRecord = isRecord(settings.storefrontDrafts) ? { ...settings.storefrontDrafts } : {};
  return { ...settings, storefrontDrafts: { ...drafts, [storeId]: theme } };
}

export function publishStorefrontThemeSettings(
  currentSettings: unknown, storeId: string, revisionId = 'publish-' + storeId, createdAt = new Date().toISOString()
): JsonRecord | null {
  if (!isRecord(currentSettings) || !isRecord(currentSettings.storefrontDrafts)) return null;
  const theme = parseStorefrontTheme(currentSettings.storefrontDrafts[storeId]);
  if (!theme) return null;

  let settings: JsonRecord = isRecord(currentSettings) ? { ...currentSettings } : {};
  const storefronts: JsonRecord = isRecord(settings.storefronts) ? { ...settings.storefronts } : {};
  settings = appendStorefrontRevision(settings, storeId, parseStorefrontTheme(storefronts[storeId]) ?? DEFAULT_STOREFRONT_THEME, revisionId, createdAt, 'Before publish');
  const nextStorefronts: JsonRecord = isRecord(settings.storefronts) ? { ...settings.storefronts } : {};
  const drafts: JsonRecord = isRecord(settings.storefrontDrafts) ? { ...settings.storefrontDrafts } : {};
  delete drafts[storeId];

  return { ...settings, storefronts: { ...nextStorefronts, [storeId]: theme }, storefrontDrafts: drafts };
}
