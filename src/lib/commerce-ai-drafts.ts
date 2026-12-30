import { normalizeProductCategory, parseProductTags } from '@/lib/catalogue-taxonomy';

type JsonRecord = Record<string, unknown>;

export type StorefrontSectionDraft = {
  type: 'promo_banner' | 'benefits' | 'faq';
  title: string;
  body: string;
  buttonLabel?: string;
  blocks?: string[];
};

export type StorefrontAiDraft = {
  heroTitle: string;
  heroSubtitle: string;
  sections: StorefrontSectionDraft[];
};

export type CatalogueAiDraft = {
  title: string;
  description: string;
  category: string | null;
  tags: string[];
  imageIndex?: number;
};

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanString(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string') return null;
  const result = value.trim();
  return result.length >= min && result.length <= max ? result : null;
}

export function parseCommerceAiJson(content: unknown): JsonRecord | null {
  if (typeof content !== 'string' || content.length > 30000) return null;
  const fence = String.fromCharCode(96).repeat(3);
  const cleaned = content.trim()
    .replace(new RegExp('^' + fence + '(?:json)?\\s*', 'i'), '')
    .replace(new RegExp('\\s*' + fence + '$'), '');
  try {
    const parsed: unknown = JSON.parse(cleaned);
    return isRecord(parsed) ? parsed : null;
  } catch {
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first < 0 || last <= first) return null;
    try {
      const parsed: unknown = JSON.parse(cleaned.slice(first, last + 1));
      return isRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
}

export function validateStorefrontAiDraft(value: JsonRecord): StorefrontAiDraft | null {
  const heroTitle = cleanString(value.heroTitle, 4, 90);
  const heroSubtitle = cleanString(value.heroSubtitle, 10, 220);
  if (!heroTitle || !heroSubtitle || !Array.isArray(value.sections) || value.sections.length > 3) return null;

  const allowed = new Set(['promo_banner', 'benefits', 'faq']);
  const sections: StorefrontSectionDraft[] = [];
  const seen = new Set<string>();
  for (const entry of value.sections) {
    if (!isRecord(entry) || typeof entry.type !== 'string' || !allowed.has(entry.type) || seen.has(entry.type)) return null;
    const title = cleanString(entry.title, 1, 90);
    const body = cleanString(entry.body, 0, 300);
    const buttonLabel = entry.buttonLabel === undefined ? undefined : cleanString(entry.buttonLabel, 0, 40);
    if (!title || body === null || (entry.buttonLabel !== undefined && typeof buttonLabel !== 'string')) return null;

    let blocks: string[] | undefined;
    if (entry.blocks !== undefined) {
      if (!Array.isArray(entry.blocks) || entry.blocks.length > 6) return null;
      blocks = [];
      for (const item of entry.blocks) {
        const block = cleanString(item, 1, 250);
        if (!block) return null;
        blocks.push(block);
      }
    }

    seen.add(entry.type);
    sections.push({
      type: entry.type as StorefrontSectionDraft['type'],
      title,
      body,
      ...(typeof buttonLabel === 'string' ? { buttonLabel } : {}),
      ...(blocks !== undefined ? { blocks } : {})
    });
  }

  return { heroTitle, heroSubtitle, sections };
}

export function validateCatalogueAiDraft(value: JsonRecord, imageCount = 0): CatalogueAiDraft | null {
  const title = cleanString(value.title, 2, 200);
  const description = cleanString(value.description, 20, 2000);
  const categoryInput = typeof value.category === 'string' ? value.category : '';
  const category = normalizeProductCategory(categoryInput);
  const rawTags = Array.isArray(value.tags) && value.tags.every((tag) => typeof tag === 'string')
    ? (value.tags as string[]).join(', ')
    : '';
  const tags = parseProductTags(rawTags);
  const imageIndex = value.imageIndex;

  if (imageIndex !== undefined && (
    !Number.isInteger(imageIndex) || (imageIndex as number) < 0 || (imageIndex as number) >= imageCount
  )) return null;
  if (!title || !description || category === undefined || !tags) return null;
  return {
    title,
    description,
    category,
    tags,
    ...(typeof imageIndex === 'number' ? { imageIndex } : {})
  };
}
