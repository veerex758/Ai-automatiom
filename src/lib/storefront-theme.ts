export type StorefrontThemePreset = 'atelier' | 'studio' | 'market';

export const STOREFRONT_ACCENTS = {
  forest: '#1d6548',
  ocean: '#245b78',
  clay: '#a94f35',
  plum: '#70456f',
  ink: '#252b35'
} as const;

export type StorefrontAccent = keyof typeof STOREFRONT_ACCENTS;

export type StorefrontTheme = {
  preset: StorefrontThemePreset;
  accent: StorefrontAccent;
  heroTitle: string;
  heroSubtitle: string;
  showCategories: boolean;
};

export const DEFAULT_STOREFRONT_THEME: StorefrontTheme = {
  preset: 'atelier',
  accent: 'forest',
  heroTitle: 'Thoughtful finds. Easy ordering.',
  heroSubtitle: 'Discover the collection, choose what you love and check out securely.',
  showCategories: true
};

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseStorefrontTheme(value: unknown): StorefrontTheme | null {
  if (!isRecord(value)) return null;
  const preset = value.preset;
  const accent = value.accent;
  const heroTitle = typeof value.heroTitle === 'string' ? value.heroTitle.trim() : '';
  const heroSubtitle = typeof value.heroSubtitle === 'string' ? value.heroSubtitle.trim() : '';

  if (preset !== 'atelier' && preset !== 'studio' && preset !== 'market') return null;
  if (typeof accent !== 'string' || !Object.prototype.hasOwnProperty.call(STOREFRONT_ACCENTS, accent)) return null;
  if (heroTitle.length < 4 || heroTitle.length > 90 || heroSubtitle.length < 10 || heroSubtitle.length > 220) return null;
  if (typeof value.showCategories !== 'boolean') return null;

  return { preset, accent: accent as StorefrontAccent, heroTitle, heroSubtitle, showCategories: value.showCategories };
}

export function parseStorefrontThemeJson(value: string): StorefrontTheme | null {
  if (value.length > 2000) return null;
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

export function updateStorefrontThemeSettings(
  currentSettings: unknown,
  storeId: string,
  theme: StorefrontTheme
): JsonRecord {
  const settings: JsonRecord = isRecord(currentSettings) ? { ...currentSettings } : {};
  const storefronts: JsonRecord = isRecord(settings.storefronts) ? { ...settings.storefronts } : {};
  return { ...settings, storefronts: { ...storefronts, [storeId]: theme } };
}
