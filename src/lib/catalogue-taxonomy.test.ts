import { describe, expect, it } from 'vitest';
import { normalizeProductCategory, parseProductTags } from './catalogue-taxonomy';

describe('normalizeProductCategory', () => {
  it('trims and collapses whitespace', () => {
    expect(normalizeProductCategory('  Home   &   Living  ')).toBe('Home & Living');
  });

  it('uses null for an optional empty category', () => {
    expect(normalizeProductCategory('   ')).toBeNull();
  });

  it('rejects categories that are too long or contain unsafe punctuation', () => {
    expect(normalizeProductCategory('x'.repeat(81))).toBeUndefined();
    expect(normalizeProductCategory('<script>')).toBeUndefined();
  });
});

describe('parseProductTags', () => {
  it('trims, collapses whitespace and deduplicates without case sensitivity', () => {
    expect(parseProductTags(' New   Arrival, sale, NEW ARRIVAL, Home & Living '))
      .toEqual(['New Arrival', 'sale', 'Home & Living']);
  });

  it('returns an empty list when no tags are supplied', () => {
    expect(parseProductTags('')).toEqual([]);
  });

  it('rejects tags over the per-tag length limit', () => {
    expect(parseProductTags('x'.repeat(41))).toBeUndefined();
  });

  it('rejects more than 20 non-empty tags', () => {
    expect(parseProductTags(Array.from({ length: 21 }, (_, index) => 'tag' + index).join(',')))
      .toBeUndefined();
  });

  it('rejects markup and punctuation that do not belong in tags', () => {
    expect(parseProductTags('<script>')).toBeUndefined();
    expect(parseProductTags('bad,tag!')).toBeUndefined();
  });
});
