import { describe, expect, it } from 'vitest';
import {
  parseCommerceAiJson,
  validateCatalogueAiDraft,
  validateStorefrontAiDraft
} from './commerce-ai-drafts';

describe('Commerce AI draft validation', () => {
  it('parses plain JSON and fenced JSON responses', () => {
    expect(parseCommerceAiJson('{"title":"Example"}')).toEqual({ title: 'Example' });
    expect(parseCommerceAiJson('```json\n{"title":"Example"}\n```')).toEqual({ title: 'Example' });
    expect(parseCommerceAiJson('not JSON')).toBeNull();
  });

  it('accepts a bounded storefront copy draft and approved section types', () => {
    const draft = validateStorefrontAiDraft({
      heroTitle: 'Everyday style, thoughtfully chosen',
      heroSubtitle: 'Explore useful products from a local business.',
      sections: [
        { type: 'promo_banner', title: 'New arrivals', body: 'See what is new in our collection.', buttonLabel: 'Browse now' },
        { type: 'faq', title: 'Common questions', body: 'Helpful information.', blocks: ['How do I order? Add to your cart and follow checkout.'] }
      ]
    });
    expect(draft?.sections).toHaveLength(2);
  });

  it('rejects unsupported claims containers, duplicate section types and oversized copy', () => {
    const validHero = { heroTitle: 'A useful storefront headline', heroSubtitle: 'A clear introduction for customers.' };
    expect(validateStorefrontAiDraft({ ...validHero, sections: [{ type: 'external_script', title: 'Code', body: '' }] })).toBeNull();
    expect(validateStorefrontAiDraft({ ...validHero, sections: [
      { type: 'faq', title: 'Questions', body: '' },
      { type: 'faq', title: 'More questions', body: '' }
    ] })).toBeNull();
    expect(validateStorefrontAiDraft({ ...validHero, sections: [{ type: 'faq', title: 'x'.repeat(100), body: '' }] })).toBeNull();
  });

  it('validates catalogue tags and categories using the merchant catalogue rules', () => {
    const draft = validateCatalogueAiDraft({
      title: 'Handmade storage basket',
      description: 'A practical woven basket for organising everyday household items.',
      category: 'Home & Living',
      tags: ['Handmade', 'Storage', 'Home']
    });
    expect(draft?.category).toBe('Home & Living');
    expect(draft?.tags).toEqual(['Handmade', 'Storage', 'Home']);
  });

  it('rejects unsafe catalogue tags rather than silently saving them', () => {
    expect(validateCatalogueAiDraft({
      title: 'Product name',
      description: 'A sufficiently long description for a product listing.',
      category: 'javascript:alert(1)',
      tags: ['new']
    })).toBeNull();
    expect(validateCatalogueAiDraft({
      title: 'Product name',
      description: 'A sufficiently long description for a product listing.',
      category: 'Home',
      tags: ['<script>']
    })).toBeNull();
  });
});
