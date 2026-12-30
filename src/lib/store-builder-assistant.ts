import {
  createStorefrontSection,
  parseStorefrontThemeJson,
  type StorefrontAccent,
  type StorefrontBackground,
  type StorefrontButtonStyle,
  type StorefrontContentWidth,
  type StorefrontFont,
  type StorefrontPageTemplate,
  type StorefrontSectionType,
  type StorefrontTheme,
  type StorefrontThemePreset
} from '@/lib/storefront-theme';
import { validateCatalogueAiDraft, type CatalogueAiDraft } from '@/lib/commerce-ai-drafts';

type JsonRecord = Record<string, unknown>;

export type StoreBuilderAssistantPlan = {
  message: string;
  draftTheme: StorefrontTheme;
  businessProfile: {
    industry: string;
    targetCustomers: string;
    brandVoice: string;
    valueProposition?: string;
  };
  catalogueSuggestions: CatalogueAiDraft[];
  setupChecklist: string[];
};

const PRESETS: StorefrontThemePreset[] = ['atelier', 'studio', 'market', 'luxe', 'bold', 'nature'];
const ACCENTS: StorefrontAccent[] = ['forest', 'ocean', 'clay', 'plum', 'ink'];
const FONTS: StorefrontFont[] = ['sans', 'serif', 'rounded'];
const BUTTON_STYLES: StorefrontButtonStyle[] = ['solid', 'outline', 'pill'];
const WIDTHS: StorefrontContentWidth[] = ['standard', 'wide', 'narrow'];
const BACKGROUNDS: StorefrontBackground[] = ['white', 'paper', 'warm', 'cool'];
const SECTION_TYPES: StorefrontSectionType[] = [
  'hero', 'featured_products', 'category_list', 'promo_banner', 'benefits',
  'faq', 'footer', 'image_gallery', 'testimonials', 'split_content'
];
const PAGE_TEMPLATES: StorefrontPageTemplate[] = ['story', 'contact', 'faq', 'policy'];

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanString(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string') return null;
  const result = value.trim();
  return result.length >= min && result.length <= max ? result : null;
}

function optionalEnum<T extends string>(value: unknown, values: readonly T[]): T | undefined {
  return typeof value === 'string' && values.includes(value as T) ? value as T : undefined;
}

function parseTextList(value: unknown, maxItems: number, maxLength: number): string[] | null {
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const result: string[] = [];
  for (const item of value) {
    const text = cleanString(item, 1, maxLength);
    if (!text) return null;
    result.push(text);
  }
  return result;
}

/**
 * Validates model output and applies only storefront draft fields to the existing
 * versioned theme. It deliberately has no publication, payment, shipping, domain,
 * stock or checkout mutation capability.
 */
export function buildStoreBuilderAssistantPlan(
  currentTheme: StorefrontTheme,
  value: unknown,
  createId: () => string = () => 'ai-' + crypto.randomUUID(),
  imageCount = 0
): StoreBuilderAssistantPlan | null {
  if (!isRecord(value) || !isRecord(value.businessProfile) || !isRecord(value.design)) return null;

  const message = cleanString(value.message, 1, 1200);
  const industry = cleanString(value.businessProfile.industry, 2, 100);
  const targetCustomers = cleanString(value.businessProfile.targetCustomers, 5, 180);
  const brandVoice = cleanString(value.businessProfile.brandVoice, 2, 100);
  const valueProposition = value.businessProfile.valueProposition === undefined
    ? undefined : cleanString(value.businessProfile.valueProposition, 5, 200);
  if (!message || !industry || !targetCustomers || !brandVoice
    || (value.businessProfile.valueProposition !== undefined && !valueProposition)) return null;

  const design = value.design;
  const preset = optionalEnum(design.preset, PRESETS);
  const accent = optionalEnum(design.accent, ACCENTS);
  const heroTitle = cleanString(design.heroTitle, 4, 90);
  const heroSubtitle = cleanString(design.heroSubtitle, 10, 220);
  if (!preset || !accent || !heroTitle || !heroSubtitle || !Array.isArray(design.sections)
    || design.sections.length < 3 || design.sections.length > 12
    || !Array.isArray(design.pages) || design.pages.length < 5 || design.pages.length > 10) return null;

  let brand = { ...currentTheme.brand };
  if (design.brand !== undefined) {
    if (!isRecord(design.brand)) return null;
    const headingFont = design.brand.headingFont === undefined ? brand.headingFont : optionalEnum(design.brand.headingFont, FONTS);
    const bodyFont = design.brand.bodyFont === undefined ? brand.bodyFont : optionalEnum(design.brand.bodyFont, FONTS);
    const buttonStyle = design.brand.buttonStyle === undefined ? brand.buttonStyle : optionalEnum(design.brand.buttonStyle, BUTTON_STYLES);
    const contentWidth = design.brand.contentWidth === undefined ? brand.contentWidth : optionalEnum(design.brand.contentWidth, WIDTHS);
    const background = design.brand.background === undefined ? brand.background : optionalEnum(design.brand.background, BACKGROUNDS);
    if (!headingFont || !bodyFont || !buttonStyle || !contentWidth || !background) return null;
    brand = { ...brand, headingFont, bodyFont, buttonStyle, contentWidth, background };
  }

  const seenSections = new Set<string>();
  const generatedSections: StorefrontTheme['sections'] = [];
  for (const item of design.sections) {
    if (!isRecord(item) || typeof item.type !== 'string' || !SECTION_TYPES.includes(item.type as StorefrontSectionType)
      || seenSections.has(item.type)) return null;
    const type = item.type as StorefrontSectionType;
    const title = cleanString(item.title, 1, 90);
    const body = cleanString(item.body, 0, 300);
    const buttonLabel = item.buttonLabel === undefined ? undefined : cleanString(item.buttonLabel, 0, 40);
    const blocks = item.blocks === undefined ? [] : parseTextList(item.blocks, 8, 250);
    const enabled = item.enabled === undefined ? true : item.enabled;
    if (!title || body === null || (item.buttonLabel !== undefined && buttonLabel === null)
      || blocks === null || typeof enabled !== 'boolean') return null;

    const existing = currentTheme.sections.find((section) => section.type === type);
    const base = existing ?? createStorefrontSection(type, createId());
    const nextBlocks = item.blocks === undefined ? base.blocks : blocks.map((content, index) => ({
      id: base.blocks[index]?.id ?? createId(),
      type: type === 'benefits' ? 'badge' as const : 'text' as const,
      content
    }));
    generatedSections.push({
      ...base,
      enabled: type === 'featured_products' ? true : enabled,
      title,
      body,
      buttonLabel: buttonLabel ?? base.buttonLabel,
      blocks: nextBlocks
    });
    seenSections.add(type);
  }

  const orderedSections = [
    ...generatedSections,
    ...currentTheme.sections.filter((section) => !seenSections.has(section.type))
  ].slice(0, 12);
  if (!orderedSections.some((section) => section.type === 'featured_products')) {
    const existing = currentTheme.sections.find((section) => section.type === 'featured_products');
    if (existing && orderedSections.length < 12) orderedSections.push({ ...existing, enabled: true });
    else return null;
  }

  const requiredPageTemplates: Record<string, StorefrontPageTemplate> = {
    about: 'story', contact: 'contact', faq: 'faq', shipping: 'policy', returns: 'policy'
  };
  const seenPages = new Set<string>();
  const pages = [...currentTheme.pages];
  for (const item of design.pages) {
    if (!isRecord(item)) return null;
    const slug = cleanString(item.slug, 1, 48);
    const title = cleanString(item.title, 1, 90);
    const body = cleanString(item.body, 40, 3000);
    const template = optionalEnum(item.template, PAGE_TEMPLATES);
    const enabled = item.enabled === undefined ? true : item.enabled;
    const hasBlocks = Object.prototype.hasOwnProperty.call(item, 'blocks');
    const blocks = hasBlocks ? parseTextList(item.blocks, 12, 1000) : null;
    if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug === 'home'
      || !title || !body || !template || typeof enabled !== 'boolean' || (hasBlocks && blocks === null)
      || (requiredPageTemplates[slug] !== undefined && (requiredPageTemplates[slug] !== template || enabled !== true))
      || seenPages.has(slug)) return null;
    const existingIndex = pages.findIndex((page) => page.slug === slug);
    const existing = existingIndex >= 0 ? pages[existingIndex] : null;
    const page = {
      id: existing?.id ?? createId(),
      slug,
      title,
      body,
      template,
      enabled,
      blocks: hasBlocks ? (blocks ?? []).map((content, index) => ({
        id: existing?.blocks[index]?.id ?? createId(),
        type: 'text' as const,
        content
      })) : existing?.blocks ?? []
    };
    if (slug === 'faq' && (!hasBlocks || !blocks || blocks.length < 3 || blocks.some((entry) => {
      const questionEnd = entry.indexOf('?');
      return questionEnd < 8 || entry.slice(questionEnd + 1).trim().length < 20;
    }))) return null;
    if (existingIndex >= 0) pages[existingIndex] = { ...pages[existingIndex], ...page };
    else if (pages.length < 20) pages.push(page);
    else return null;
    seenPages.add(slug);
  }

  if (!['about', 'contact', 'faq', 'shipping', 'returns'].every((slug) => seenPages.has(slug))) return null;

  const seo = design.seo === undefined ? currentTheme.seo : design.seo;
  if (!isRecord(seo)) return null;
  const seoTitle = seo.title === undefined ? currentTheme.seo.title : cleanString(seo.title, 0, 70);
  const seoDescription = seo.description === undefined ? currentTheme.seo.description : cleanString(seo.description, 0, 320);
  const indexingEnabled = seo.indexingEnabled === undefined ? currentTheme.seo.indexingEnabled : seo.indexingEnabled;
  if (seoTitle === null || seoDescription === null || typeof indexingEnabled !== 'boolean') return null;

  const candidate = parseStorefrontThemeJson(JSON.stringify({
    ...currentTheme,
    preset,
    accent,
    heroTitle,
    heroSubtitle,
    brand,
    pages,
    sections: orderedSections.map((section) => section.type === 'hero'
      ? { ...section, title: heroTitle, body: heroSubtitle }
      : section),
    seo: { ...currentTheme.seo, title: seoTitle, description: seoDescription, indexingEnabled }
  }));
  if (!candidate) return null;

  if (!Array.isArray(value.catalogueSuggestions) || value.catalogueSuggestions.length > 8) return null;
  const catalogueSuggestions: CatalogueAiDraft[] = [];
  for (const item of value.catalogueSuggestions) {
    if (!isRecord(item)) return null;
    const suggestion = validateCatalogueAiDraft(item, imageCount);
    if (!suggestion) return null;
    catalogueSuggestions.push(suggestion);
  }

  const setupChecklist = parseTextList(value.setupChecklist, 8, 180);
  if (!setupChecklist || setupChecklist.length < 1) return null;

  return {
    message,
    draftTheme: candidate,
    businessProfile: {
      industry,
      targetCustomers,
      brandVoice,
      ...(valueProposition ? { valueProposition } : {})
    },
    catalogueSuggestions,
    setupChecklist
  };
}
