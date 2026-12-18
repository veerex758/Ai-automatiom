const MAX_CATEGORY_LENGTH = 80;
const MAX_TAG_COUNT = 20;
const MAX_TAG_LENGTH = 40;
const CATEGORY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 &/_-]*$/;
const TAG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 &_-]*$/;

/**
 * Normalize a merchant-entered category.
 * Returns null for an empty optional category and undefined for invalid input.
 */
export function normalizeProductCategory(value: string): string | null | undefined {
  const category = value.trim().replace(/\s+/g, ' ');
  if (!category) return null;
  if (category.length > MAX_CATEGORY_LENGTH || !CATEGORY_PATTERN.test(category)) {
    return undefined;
  }
  return category;
}

/**
 * Parse comma-separated product tags into a bounded, case-insensitively unique
 * list. Returns undefined when the supplied values do not meet the catalogue
 * contract.
 */
export function parseProductTags(value: string): string[] | undefined {
  const raw = value.split(',').map((tag) => tag.trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (raw.length > MAX_TAG_COUNT) return undefined;

  const tags: string[] = [];
  const seen = new Set<string>();
  for (const tag of raw) {
    if (tag.length > MAX_TAG_LENGTH || !TAG_PATTERN.test(tag)) return undefined;
    const key = tag.toLocaleLowerCase('en');
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

/** Build a safe lowercase URL slug from a merchant-entered name. */
export function makeCatalogueSlug(value: string): string | undefined {
  const slug = value.trim()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
  return slug && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ? slug : undefined;
}
