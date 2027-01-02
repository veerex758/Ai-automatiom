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
  catalogueSuggestions: StoreBuilderCatalogueSuggestion[];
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
  'faq', 'footer', 'image_gallery', 'video', 'testimonials', 'split_content'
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


export type StoreBuilderCatalogueSuggestion = CatalogueAiDraft & {
  sourceImageAssetIds: string[];
  sourceTextEvidence: string | null;
  merchantChecks: string[];
  confirmationRequired: true;
};

function normalizedCatalogueText(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
}


/**
 * Returns bounded, non-sensitive field-level reasons why model output cannot
 * become a private Store Builder draft. New product suggestions must have
 * provenance from uploaded images or exact merchant text, and remain drafts
 * requiring merchant confirmation; they are never live catalogue records.
 */
export function getStoreBuilderAssistantValidationIssues(
  value: unknown,
  uploadedImageIds: readonly string[] = [],
  merchantMessage = '',
  imageCount = uploadedImageIds.length
): string[] {
  const issues: string[] = [];
  const add = (path: string, reason: string) => {
    if (issues.length < 10) issues.push(path + ': ' + reason);
  };
  if (!isRecord(value)) return ['response: expected one JSON object'];
  if (!isRecord(value.businessProfile)) add('businessProfile', 'must be an object');
  if (!isRecord(value.design)) add('design', 'must be an object');
  const profile = isRecord(value.businessProfile) ? value.businessProfile : {};
  const design = isRecord(value.design) ? value.design : {};

  const checkString = (source: JsonRecord, key: string, path: string, min: number, max: number, optional = false) => {
    const item = source[key];
    if (item === undefined && optional) return;
    if (typeof item !== 'string' || item.trim().length < min || item.trim().length > max) {
      add(path, 'must be a string of ' + min + '–' + max + ' characters');
    }
  };

  checkString(value, 'message', 'message', 1, 1200);
  checkString(profile, 'industry', 'businessProfile.industry', 2, 100);
  checkString(profile, 'targetCustomers', 'businessProfile.targetCustomers', 5, 180);
  checkString(profile, 'brandVoice', 'businessProfile.brandVoice', 2, 100);
  checkString(profile, 'valueProposition', 'businessProfile.valueProposition', 5, 200, true);

  if (!PRESETS.includes(design.preset as StorefrontThemePreset)) add('design.preset', 'must be one of: ' + PRESETS.join(', '));
  if (!ACCENTS.includes(design.accent as StorefrontAccent)) add('design.accent', 'must be one of: ' + ACCENTS.join(', '));
  checkString(design, 'heroTitle', 'design.heroTitle', 4, 90);
  checkString(design, 'heroSubtitle', 'design.heroSubtitle', 10, 220);

  if (design.brand !== undefined) {
    if (!isRecord(design.brand)) add('design.brand', 'must be an object');
    else {
      const brand = design.brand;
      const enums: Array<[string, readonly string[]]> = [
        ['headingFont', FONTS], ['bodyFont', FONTS], ['buttonStyle', BUTTON_STYLES],
        ['contentWidth', WIDTHS], ['background', BACKGROUNDS]
      ];
      for (const [key, allowed] of enums) {
        if (brand[key] !== undefined && !allowed.includes(String(brand[key]))) {
          add('design.brand.' + key, 'must be one of: ' + allowed.join(', '));
        }
      }
    }
  }

  if (!Array.isArray(design.sections)) add('design.sections', 'must be an array with 3–12 sections');
  else {
    if (design.sections.length < 3 || design.sections.length > 12) add('design.sections', 'must contain 3–12 sections');
    const seen = new Set<string>();
    for (let index = 0; index < design.sections.length; index++) {
      const section = design.sections[index];
      const path = 'design.sections[' + index + ']';
      if (!isRecord(section)) { add(path, 'must be an object'); continue; }
      const type = typeof section.type === 'string' ? section.type : '';
      if (!SECTION_TYPES.includes(type as StorefrontSectionType)) add(path + '.type', 'must be one of the supported section types: ' + SECTION_TYPES.join(', '));
      if (type === 'testimonials') add(path + '.type', 'cannot be generated without verified customer review records');
      if (type && seen.has(type)) add(path + '.type', 'section types must be unique');
      if (type) seen.add(type);
      checkString(section, 'title', path + '.title', 1, 90);
      checkString(section, 'body', path + '.body', 0, 300);
      checkString(section, 'buttonLabel', path + '.buttonLabel', 0, 40, true);
      if (section.enabled !== undefined && typeof section.enabled !== 'boolean') add(path + '.enabled', 'must be a boolean');
      if (section.blocks !== undefined) {
        if (!Array.isArray(section.blocks) || section.blocks.length > 8
          || section.blocks.some(block => typeof block !== 'string' || block.trim().length < 1 || block.trim().length > 250)) {
          add(path + '.blocks', 'must contain at most 8 plain-text blocks, each 1–250 characters');
        }
      }
    }
    if (!seen.has('featured_products')) add('design.sections', 'must include one featured_products section');
  }

  const requiredTemplates: Record<string, string> = {
    about: 'story', contact: 'contact', faq: 'faq', shipping: 'policy', returns: 'policy'
  };
  if (!Array.isArray(design.pages)) add('design.pages', 'must be an array containing all five standard pages');
  else {
    if (design.pages.length < 5 || design.pages.length > 10) add('design.pages', 'must contain 5–10 pages');
    const seen = new Set<string>();
    for (let index = 0; index < design.pages.length; index++) {
      const page: unknown = design.pages[index];
      const path = 'design.pages[' + index + ']';
      if (!isRecord(page)) { add(path, 'must be an object'); continue; }
      const slug = typeof page.slug === 'string' ? page.slug.trim() : '';
      if (!slug || slug.length > 48 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug === 'home') {
        add(path + '.slug', 'must be a unique lowercase URL slug of at most 48 characters');
      }
      if (slug && seen.has(slug)) add(path + '.slug', 'page slugs must be unique');
      if (slug) seen.add(slug);
      checkString(page, 'title', path + '.title', 1, 90);
      checkString(page, 'body', path + '.body', 1, 3000);
      if (!PAGE_TEMPLATES.includes(page.template as StorefrontPageTemplate)) add(path + '.template', 'must be one of: ' + PAGE_TEMPLATES.join(', '));
      if (requiredTemplates[slug] && page.template !== requiredTemplates[slug]) add(path + '.template', 'the ' + slug + ' page must use the ' + requiredTemplates[slug] + ' template');
      if (page.enabled !== undefined && typeof page.enabled !== 'boolean') add(path + '.enabled', 'must be a boolean');
      if (page.blocks !== undefined && (!Array.isArray(page.blocks) || page.blocks.length > 12
        || page.blocks.some(block => typeof block !== 'string' || block.trim().length < 1 || block.trim().length > 1000))) {
        add(path + '.blocks', 'must contain at most 12 plain-text blocks, each 1–1,000 characters');
      }
    }
    for (const slug of Object.keys(requiredTemplates)) {
      if (!seen.has(slug)) add('design.pages', 'missing required page: ' + slug);
    }
  }

  if (design.seo !== undefined) {
    if (!isRecord(design.seo)) add('design.seo', 'must be an object');
    else {
      checkString(design.seo, 'title', 'design.seo.title', 0, 70, true);
      checkString(design.seo, 'description', 'design.seo.description', 0, 320, true);
      if (design.seo.indexingEnabled !== undefined && typeof design.seo.indexingEnabled !== 'boolean') {
        add('design.seo.indexingEnabled', 'must be a boolean');
      }
      for (const key of ['canonicalUrl', 'openGraphImageUrl']) {
        if (design.seo[key] !== undefined) add('design.seo.' + key, 'must be omitted; Commerce keeps verified URL settings from the current draft');
      }
    }
  }

  if (!Array.isArray(value.catalogueSuggestions)) add('catalogueSuggestions', 'must be an array; use [] when no product is supported by the supplied images or merchant prompt');
  else if (value.catalogueSuggestions.length > 8) add('catalogueSuggestions', 'must contain at most 8 items');
  else {
    const seenTitles = new Set<string>();
    const usedImageIds = new Set<string>();
    const usedTextEvidence = new Set<string>();
    const usedDirectImageIndexes = new Set<number>();
    const allowedImageIds = new Set(uploadedImageIds.map(id => id.toLowerCase()));
    const merchantEvidence = normalizedCatalogueText(merchantMessage);
    for (let index = 0; index < value.catalogueSuggestions.length; index++) {
      const item = value.catalogueSuggestions[index];
      const path = 'catalogueSuggestions[' + index + ']';
      if (!isRecord(item)) { add(path, 'must be an object'); continue; }
      const parsed = validateCatalogueAiDraft(item, imageCount);
      if (!parsed) { add(path, 'must have a valid title, 20–2,000 character description, supported category and safe tags'); continue; }
      const key = normalizedCatalogueText(parsed.title);
      if (seenTitles.has(key)) add(path + '.title', 'duplicate product drafts are not allowed');
      seenTitles.add(key);

      const imageIds = item.sourceImageAssetIds;
      const validImageIds = imageIds === undefined
        ? uploadedImageIds.length === 0
        : Array.isArray(imageIds) && imageIds.length <= 3
          && imageIds.every(id => typeof id === 'string' && allowedImageIds.has(id.toLowerCase()))
          && new Set(imageIds.map(id => String(id).toLowerCase())).size === imageIds.length;
      const hasDirectImageEvidence = typeof item.imageIndex === 'number'
        && Number.isInteger(item.imageIndex) && item.imageIndex >= 0 && item.imageIndex < imageCount;
      if (!validImageIds) {
        add(path + '.sourceImageAssetIds', 'must contain only unique image IDs uploaded for this store in the current request');
      }
      const normalizedImageIds = validImageIds && Array.isArray(imageIds)
        ? imageIds.map(id => (id as string).toLowerCase()) : [];
      if (normalizedImageIds.some(id => usedImageIds.has(id))) {
        add(path + '.sourceImageAssetIds', 'an uploaded photo may support only one product draft; combine multiple angles for the same product in that one suggestion');
      }
      normalizedImageIds.forEach(id => usedImageIds.add(id));
      if (hasDirectImageEvidence) {
        if (usedDirectImageIndexes.has(item.imageIndex as number)) {
          add(path + '.imageIndex', 'a directly uploaded photo may support only one product draft');
        }
        usedDirectImageIndexes.add(item.imageIndex as number);
      }

      const sourceTextEvidence = item.sourceTextEvidence;
      const normalizedTextEvidence = typeof sourceTextEvidence === 'string'
        ? normalizedCatalogueText(sourceTextEvidence)
        : '';
      const hasTextEvidence = Boolean(normalizedTextEvidence)
        && normalizedTextEvidence.length >= 3
        && normalizedTextEvidence.length <= 200
        && merchantEvidence.includes(normalizedTextEvidence);

      // A vision model can describe visible colour/shape, but cannot infer these
      // non-visible material, quality, certification, technical or property facts.
      const proposalText = normalizedCatalogueText([
        parsed.title, parsed.description, parsed.category ?? '', ...parsed.tags
      ].join(' '));
      const highRiskClaims = [
        'cotton', 'leather', 'silk', 'wool', 'linen', 'cashmere', 'suede',
        'organic', 'vegan', 'waterproof', 'water-resistant', 'water resistant',
        'hypoallergenic', 'antibacterial', 'anti-bacterial', 'non-toxic', 'non toxic',
        'authentic', 'genuine', 'certified', 'certification', 'warranty',
        'guaranteed', 'premium', 'medical grade', 'food grade'
      ];
      for (const claim of highRiskClaims) {
        if (proposalText.includes(claim) && !merchantEvidence.includes(claim)) {
          add(path + '.description', 'must not assert material, quality, certification or performance claims that the merchant did not state');
          break;
        }
      }
      if (/\b\d+(?:[.,]\d+)?\s?(?:mm|cm|m|kg|g|mg|ml|l|litres?|inches?|inch|sqm|sq\.? ?m|acres?|hectares?|bedrooms?|bathrooms?)\b/i.test(proposalText)
        && !/\b\d+(?:[.,]\d+)?\s?(?:mm|cm|m|kg|g|mg|ml|l|litres?|inches?|inch|sqm|sq\.? ?m|acres?|hectares?|bedrooms?|bathrooms?)\b/i.test(merchantEvidence)) {
        add(path + '.description', 'must not invent measurements, sizes, capacity or property specifications');
      }
      if (sourceTextEvidence !== undefined && sourceTextEvidence !== null && !hasTextEvidence) {
        add(path + '.sourceTextEvidence', 'must quote a literal product detail from the latest merchant prompt');
      }
      if (hasTextEvidence && usedTextEvidence.has(normalizedTextEvidence)) {
        add(path + '.sourceTextEvidence', 'the same quoted product detail cannot justify multiple unrelated product drafts');
      }
      if (hasTextEvidence) usedTextEvidence.add(normalizedTextEvidence);

      const hasImageEvidence = normalizedImageIds.length > 0 || hasDirectImageEvidence;
      if (!hasImageEvidence && !hasTextEvidence) {
        add(path + '.sourceImageAssetIds', 'every new product draft must be grounded in an uploaded product image or an exact quote from the latest merchant prompt');
      }
      const merchantChecks = item.merchantChecks;
      if (!Array.isArray(merchantChecks) || merchantChecks.length < 1 || merchantChecks.length > 8
        || merchantChecks.some(check => typeof check !== 'string' || check.trim().length < 1 || check.trim().length > 180)) {
        add(path + '.merchantChecks', 'must list 1–8 facts the merchant must confirm before creating this product');
      }
    }
  }

  if (!Array.isArray(value.setupChecklist)) add('setupChecklist', 'must be an array of 1–8 items');
  else if (value.setupChecklist.length < 1 || value.setupChecklist.length > 8
    || value.setupChecklist.some(item => typeof item !== 'string' || item.trim().length < 1 || item.trim().length > 180)) {
    add('setupChecklist', 'must contain 1–8 plain-text items, each 1–180 characters');
  }

  return issues;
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
  uploadedImageIds: readonly string[] = [],
  merchantMessage = '',
  imageCount = uploadedImageIds.length
): StoreBuilderAssistantPlan | null {
  if (getStoreBuilderAssistantValidationIssues(value, uploadedImageIds, merchantMessage, imageCount).length > 0) return null;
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
    const body = cleanString(item.body, 1, 3000);
    const template = optionalEnum(item.template, PAGE_TEMPLATES);
    const enabled = item.enabled === undefined ? true : item.enabled;
    const hasBlocks = Object.prototype.hasOwnProperty.call(item, 'blocks');
    const blocks = hasBlocks ? parseTextList(item.blocks, 12, 1000) : null;
    if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug === 'home'
      || !title || !body || !template || typeof enabled !== 'boolean' || (hasBlocks && blocks === null)
      || (requiredPageTemplates[slug] !== undefined && requiredPageTemplates[slug] !== template)
      || seenPages.has(slug)) return null;
    const existingIndex = pages.findIndex((page) => page.slug === slug);
    const existing = existingIndex >= 0 ? pages[existingIndex] : null;
    const page: StorefrontTheme['pages'][number] = {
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
  const catalogueSuggestions: StoreBuilderCatalogueSuggestion[] = [];
  for (const item of value.catalogueSuggestions) {
    if (!isRecord(item) || (item.sourceImageAssetIds !== undefined && !Array.isArray(item.sourceImageAssetIds)) || !Array.isArray(item.merchantChecks)) return null;
    const suggestion = validateCatalogueAiDraft(item, imageCount);
    if (!suggestion) return null;
    catalogueSuggestions.push({
      ...suggestion,
      sourceImageAssetIds: Array.isArray(item.sourceImageAssetIds) ? item.sourceImageAssetIds as string[] : [],
      sourceTextEvidence: typeof item.sourceTextEvidence === 'string' ? item.sourceTextEvidence : null,
      merchantChecks: item.merchantChecks as string[],
      confirmationRequired: true
    });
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
