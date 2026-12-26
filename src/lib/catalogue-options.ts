export type ProductVariantOptions = Record<string, string>;

const OPTION_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9 &_-]{0,39}$/;
const OPTION_VALUE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 .,&'()/_+-]{0,79}$/;

/**
 * Parse a bounded JSON object of product variant option names and values.
 * Empty input is an empty options object; malformed or unsafe values return undefined.
 */
export function parseProductVariantOptions(value: string): ProductVariantOptions | undefined {
  const source = value.trim() || '{}';
  if (source.length > 1200) return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return undefined;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length > 5) return undefined;

  const normalized: ProductVariantOptions = {};
  const seen = new Set<string>();
  for (const [rawName, rawValue] of entries) {
    const name = rawName.trim().replace(/\s+/g, ' ');
    if (!OPTION_NAME_PATTERN.test(name) || typeof rawValue !== 'string') return undefined;
    const optionValue = rawValue.trim().replace(/\s+/g, ' ');
    if (!OPTION_VALUE_PATTERN.test(optionValue)) return undefined;
    const key = name.toLocaleLowerCase('en');
    if (seen.has(key)) return undefined;
    seen.add(key);
    normalized[name] = optionValue;
  }

  return Object.fromEntries(Object.entries(normalized).sort(([a], [b]) => a.localeCompare(b, 'en'))) as ProductVariantOptions;
}
