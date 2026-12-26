import { describe, expect, it } from 'vitest';
import { DEFAULT_STOREFRONT_THEME } from '@/lib/storefront-theme';
import { buildStoreBuilderAssistantPlan } from './store-builder-assistant';

function validResponse() {
  return {
    message: 'I prepared a private storefront draft for your review.',
    businessProfile: {
      industry: 'Fashion and apparel',
      targetCustomers: 'Young professionals looking for everyday clothing',
      brandVoice: 'Confident, modern and welcoming',
      valueProposition: 'Versatile everyday styles.'
    },
    design: {
      preset: 'studio',
      accent: 'ink',
      heroTitle: 'Everyday style, made effortless',
      heroSubtitle: 'Explore a considered collection for work, weekends and everything between.',
      brand: { headingFont: 'sans', bodyFont: 'sans', buttonStyle: 'solid', contentWidth: 'wide', background: 'white' },
      sections: [
        { type: 'hero', title: 'Everyday style, made effortless', body: 'Explore a considered collection for work, weekends and everything between.' },
        { type: 'category_list', title: 'Shop the collection', body: 'Find the style that fits your day.' },
        { type: 'featured_products', title: 'Featured pieces', body: 'Discover available products.' },
        { type: 'benefits', title: 'A simple shopping experience', body: 'Helpful information before you order.', blocks: ['Secure checkout'] }
      ],
      pages: [
        { slug: 'about', title: 'Our story', body: 'A longer story about the business and its approach to everyday fashion.', template: 'story', enabled: true },
        { slug: 'contact', title: 'Talk to our team', body: 'Contact the business with questions about available products and orders.', template: 'contact', enabled: true },
        { slug: 'faq', title: 'Frequently asked questions', body: 'Answers to common shopping questions.', template: 'faq', enabled: true },
        { slug: 'shipping', title: 'Delivery information', body: 'Review delivery options and timelines before placing your order.', template: 'policy', enabled: true },
        { slug: 'returns', title: 'Returns and exchanges', body: 'Review the store returns policy before placing an order.', template: 'policy', enabled: true }
      ],
      seo: { title: 'Everyday fashion | Vee Styles', description: 'Explore everyday fashion from Vee Styles.', indexingEnabled: true }
    },
    catalogueSuggestions: [
      { title: 'Everyday cotton shirt', description: 'A versatile shirt for everyday outfits and casual workwear.', category: 'Clothing', tags: ['Everyday', 'Shirts'] }
    ],
    setupChecklist: ['Confirm product prices and stock before activating listings.', 'Review payment and delivery settings in Commerce.']
  };
}

describe('AI Store Builder plan validation', () => {
  it('builds a complete, schema-valid theme draft and keeps it separate from publication', () => {
    const plan = buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, validResponse(), () => 'ai-test-id');
    expect(plan).not.toBeNull();
    expect(plan?.draftTheme.preset).toBe('studio');
    expect(plan?.draftTheme.accent).toBe('ink');
    expect(plan?.draftTheme.pages.filter((page) => page.enabled).map((page) => page.slug)).toEqual(
      expect.arrayContaining(['about', 'contact', 'faq', 'shipping', 'returns'])
    );
    expect(plan?.draftTheme.sections.some((section) => section.type === 'featured_products' && section.enabled)).toBe(true);
    expect(plan?.catalogueSuggestions).toHaveLength(1);
    expect(plan?.setupChecklist).toHaveLength(2);
    expect(JSON.stringify(plan?.draftTheme)).not.toContain('published');
  });

  it('rejects unsupported themes, section types and unsafe catalogue suggestions', () => {
    const invalidTheme = validResponse();
    invalidTheme.design.preset = 'custom-script';
    expect(buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, invalidTheme)).toBeNull();

    const invalidSection = validResponse();
    invalidSection.design.sections[1].type = 'external_script';
    expect(buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, invalidSection)).toBeNull();

    const invalidProduct = validResponse();
    invalidProduct.catalogueSuggestions[0].tags = ['<script>'];
    expect(buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, invalidProduct)).toBeNull();
  });

  it('rejects duplicate pages and overlong content', () => {
    const duplicatePages = validResponse();
    duplicatePages.design.pages.push({ ...duplicatePages.design.pages[0] });
    expect(buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, duplicatePages)).toBeNull();

    const oversized = validResponse();
    oversized.design.heroTitle = 'x'.repeat(91);
    expect(buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, oversized)).toBeNull();
  });
});
