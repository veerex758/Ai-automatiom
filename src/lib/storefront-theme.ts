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
};

export type StorefrontTheme = {
  preset: StorefrontThemePreset;
  accent: StorefrontAccent;
  heroTitle: string;
  heroSubtitle: string;
  showCategories: boolean;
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
      || !Array.isArray(entry.blocks) || entry.blocks.length > 8) return null;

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
      blocks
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

  if (preset !== 'atelier' && preset !== 'studio' && preset !== 'market') return null;
  if (typeof accent !== 'string' || !Object.prototype.hasOwnProperty.call(STOREFRONT_ACCENTS, accent)) return null;
  if (heroTitle.length < 4 || heroTitle.length > 90 || heroSubtitle.length < 10 || heroSubtitle.length > 220) return null;
  if (typeof value.showCategories !== 'boolean' || !sections) return null;

  return { preset, accent: accent as StorefrontAccent, heroTitle, heroSubtitle, showCategories: value.showCategories, sections };
}

export function parseStorefrontThemeJson(value: string): StorefrontTheme | null {
  if (value.length > 48000) return null;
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

export function updateStorefrontThemeSettings(
  currentSettings: unknown,
  storeId: string,
  theme: StorefrontTheme
): JsonRecord {
  const settings: JsonRecord = isRecord(currentSettings) ? { ...currentSettings } : {};
  const drafts: JsonRecord = isRecord(settings.storefrontDrafts) ? { ...settings.storefrontDrafts } : {};
  return { ...settings, storefrontDrafts: { ...drafts, [storeId]: theme } };
}

export function publishStorefrontThemeSettings(currentSettings: unknown, storeId: string): JsonRecord | null {
  if (!isRecord(currentSettings) || !isRecord(currentSettings.storefrontDrafts)) return null;
  const theme = parseStorefrontTheme(currentSettings.storefrontDrafts[storeId]);
  if (!theme) return null;

  const storefronts: JsonRecord = isRecord(currentSettings.storefronts) ? { ...currentSettings.storefronts } : {};
  const drafts: JsonRecord = { ...currentSettings.storefrontDrafts };
  delete drafts[storeId];

  return {
    ...currentSettings,
    storefronts: { ...storefronts, [storeId]: theme },
    storefrontDrafts: drafts
  };
}
