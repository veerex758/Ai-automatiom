import { describe, expect, it } from 'vitest';
import { DEFAULT_STOREFRONT_THEME } from '@/lib/storefront-theme';
import { buildStoreBuilderAssistantPlan, getStoreBuilderAssistantValidationIssues } from './store-builder-assistant';

const IMAGE_ID = '123e4567-e89b-12d3-a456-426614174000';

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
        { slug: 'shipping', title: 'Delivery information', body: 'Review delivery options and timelines before placing an order.', template: 'policy', enabled: true },
        { slug: 'returns', title: 'Returns and exchanges', body: 'Review the store returns policy before placing an order.', template: 'policy', enabled: true }
      ],
      seo: { title: 'Everyday fashion | Vee Styles', description: 'Explore everyday fashion from Vee Styles.', indexingEnabled: true }
    },
    catalogueSuggestions: [] as Array<{
      title: string;
      description: string;
      category: string | null;
      tags: string[];
      imageIndex?: number;
      sourceImageAssetIds: string[];
      sourceTextEvidence: string | null;
      merchantChecks: string[];
    }>,
    setupChecklist: ['Confirm product prices and stock before activating listings.', 'Review payment and delivery settings in Commerce.']
  };
}

function productDraftResponse() {
  const response = validResponse();
  response.catalogueSuggestions = [{
    title: 'Blue patterned shirt',
    description: 'A blue patterned shirt with a collar and button front, as shown in the supplied product photograph.',
    category: 'Clothing',
    tags: ['Shirt', 'Blue'],
    sourceImageAssetIds: [IMAGE_ID],
    sourceTextEvidence: null,
    merchantChecks: [
      'Confirm the material, available sizes and colour options.',
      'Enter a verified selling price, cost price, SKU and opening stock.'
    ]
  }];
  return response;
}

describe('AI Store Builder plan validation', () => {
  it('builds a complete, schema-valid private theme draft without creating catalogue records', () => {
    const plan = buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, validResponse(), () => 'ai-test-id');
    expect(plan).not.toBeNull();
    expect(plan?.draftTheme.preset).toBe('studio');
    expect(plan?.draftTheme.accent).toBe('ink');
    expect(plan?.draftTheme.pages.filter((page) => page.enabled).map((page) => page.slug)).toEqual(
      expect.arrayContaining(['about', 'contact', 'faq', 'shipping', 'returns'])
    );
    expect(plan?.draftTheme.sections.some((section) => section.type === 'featured_products' && section.enabled)).toBe(true);
    expect(plan?.catalogueSuggestions).toEqual([]);
    expect(plan?.setupChecklist).toHaveLength(2);
    expect(JSON.stringify(plan?.draftTheme)).not.toContain('published');
  });

  it('rejects unsupported themes, section types and unsafe catalogue text', () => {
    const invalidTheme = validResponse();
    invalidTheme.design.preset = 'custom-script';
    expect(buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, invalidTheme)).toBeNull();

    const invalidSection = validResponse();
    invalidSection.design.sections[1].type = 'external_script';
    expect(buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, invalidSection)).toBeNull();

    const invalidProduct = productDraftResponse();
    invalidProduct.catalogueSuggestions[0].tags = ['<script>'];
    expect(buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, invalidProduct, undefined, [IMAGE_ID])).toBeNull();
  });

  it('rejects duplicate pages and overlong content', () => {
    const duplicatePages = validResponse();
    duplicatePages.design.pages.push({ ...duplicatePages.design.pages[0] });
    expect(buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, duplicatePages)).toBeNull();

    const oversized = validResponse();
    oversized.design.heroTitle = 'x'.repeat(91);
    expect(buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, oversized)).toBeNull();
  });

  it('accepts product drafts grounded in one of the uploaded private image IDs and marks them for confirmation', () => {
    const response = productDraftResponse();
    const plan = buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, response, () => 'image-draft-id', [IMAGE_ID]);
    expect(plan?.catalogueSuggestions).toHaveLength(1);
    expect(plan?.catalogueSuggestions[0].sourceImageAssetIds).toEqual([IMAGE_ID]);
    expect(plan?.catalogueSuggestions[0].confirmationRequired).toBe(true);
    expect(plan?.catalogueSuggestions[0].merchantChecks.length).toBeGreaterThan(0);
  });

  it('rejects invented product drafts that have no image or exact merchant-text evidence', () => {
    const response = productDraftResponse();
    response.catalogueSuggestions[0].sourceImageAssetIds = [];
    response.catalogueSuggestions[0].sourceTextEvidence = null;
    const issues = getStoreBuilderAssistantValidationIssues(response, [], 'Build a modern skincare store.');
    expect(issues.some(issue => issue.includes('every new product draft must be grounded'))).toBe(true);
    expect(buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, response, undefined, [], 'Build a modern skincare store.')).toBeNull();
  });

  it('rejects materials and performance claims inferred from a photo', () => {
    const response = productDraftResponse();
    response.catalogueSuggestions[0].description =
      'A genuine leather waterproof bag made from premium organic material.';
    const issues = getStoreBuilderAssistantValidationIssues(response, [IMAGE_ID], '');
    expect(issues.some(issue => issue.includes('must not assert material, quality, certification or performance claims'))).toBe(true);
  });

  it('rejects measurements and property specifications that were not supplied by the merchant', () => {
    const response = productDraftResponse();
    response.catalogueSuggestions[0].description =
      'A four-bedroom 250 sqm property with spacious rooms and secure parking.';
    const issues = getStoreBuilderAssistantValidationIssues(response, [IMAGE_ID], '');
    expect(issues.some(issue => issue.includes('must not invent measurements, sizes, capacity or property specifications'))).toBe(true);
  });

  it('rejects reusing one uploaded photo to justify multiple unrelated product drafts', () => {
    const response = productDraftResponse();
    response.catalogueSuggestions.push({
      title: 'Unrelated accessory',
      description: 'An unrelated accessory guessed from the same uploaded image.',
      category: 'Accessories',
      tags: ['Accessory'],
      sourceImageAssetIds: [IMAGE_ID],
      sourceTextEvidence: null,
      merchantChecks: ['Confirm the product identity and all commercial details.']
    });
    const issues = getStoreBuilderAssistantValidationIssues(response, [IMAGE_ID], '');
    expect(issues.some(issue => issue.includes('an uploaded photo may support only one product draft'))).toBe(true);
  });

  it('allows property listing drafts only when grounded in an uploaded property image and flags every missing listing fact', () => {
    const response = validResponse();
    response.catalogueSuggestions = [{
      title: 'Property shown in photo — details to confirm',
      description: 'A property exterior shown in the uploaded photograph. Exact listing details have not been verified.',
      category: 'Property listings',
      tags: ['Property'],
      sourceImageAssetIds: [IMAGE_ID],
      sourceTextEvidence: null,
      merchantChecks: [
        'Confirm full address, locality and property type.',
        'Confirm sale or rental terms and the verified asking price.',
        'Verify land or floor area, title documents, amenities and current availability.'
      ]
    }];
    expect(getStoreBuilderAssistantValidationIssues(response, [IMAGE_ID], '')).toEqual([]);
  });

  it('rejects image IDs that were not uploaded for this store and turn', () => {
    const response = productDraftResponse();
    response.catalogueSuggestions[0].sourceImageAssetIds = ['987e6543-e21b-12d3-a456-426614174000'];
    const issues = getStoreBuilderAssistantValidationIssues(response, [IMAGE_ID], '');
    expect(issues.some(issue => issue.includes('sourceImageAssetIds'))).toBe(true);
  });

  it('accepts a text-grounded product proposal only when the evidence is copied from the latest prompt', () => {
    const response = productDraftResponse();
    response.catalogueSuggestions[0].sourceImageAssetIds = [];
    response.catalogueSuggestions[0].sourceTextEvidence = 'blue leather handbag';
    expect(getStoreBuilderAssistantValidationIssues(response, [], 'Please add a blue leather handbag to the product draft.')).toEqual([]);

    response.catalogueSuggestions[0].sourceTextEvidence = 'red leather suitcase';
    expect(getStoreBuilderAssistantValidationIssues(response, [], 'Please add a blue leather handbag to the product draft.')
      .some(issue => issue.includes('sourceTextEvidence'))).toBe(true);
  });

  it('returns useful field-level errors for invalid design enums and missing required pages', () => {
    const response = validResponse();
    response.design.preset = 'custom-script';
    response.design.pages = response.design.pages.filter(page => page.slug !== 'returns');
    const issues = getStoreBuilderAssistantValidationIssues(response);
    expect(issues.some(issue => issue.includes('design.preset'))).toBe(true);
    expect(issues.some(issue => issue.includes('missing required page: returns'))).toBe(true);
  });

  it('accepts the complete Commerce storefront section allowlist including video', () => {
    const response = validResponse();
    response.design.sections.push({
      type: 'video', title: 'About our business', body: 'Learn more about our approach.'
    });
    expect(getStoreBuilderAssistantValidationIssues(response)).toEqual([]);
    expect(buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, response, () => 'video-id')).not.toBeNull();
  });

  it('rejects fabricated testimonial sections without verified review records', () => {
    const response = validResponse();
    response.design.sections.push({
      type: 'testimonials',
      title: 'What customers say',
      body: 'Real customers recommend our products.'
    });
    const issues = getStoreBuilderAssistantValidationIssues(response);
    expect(issues.some(issue => issue.includes('design.sections') && issue.includes('verified customer review records'))).toBe(true);
  });

  it('accepts direct photo references only when their imageIndex belongs to this request', () => {
    const response = productDraftResponse();
    response.catalogueSuggestions[0].sourceImageAssetIds = [];
    response.catalogueSuggestions[0].sourceTextEvidence = null;
    response.catalogueSuggestions[0].imageIndex = 0;
    expect(getStoreBuilderAssistantValidationIssues(response, [], '', 1)).toEqual([]);
    const plan = buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, response, () => 'direct-photo-draft', [], '', 1);
    expect(plan?.catalogueSuggestions[0].imageIndex).toBe(0);

    response.catalogueSuggestions[0].imageIndex = 1;
    expect(getStoreBuilderAssistantValidationIssues(response, [], '', 1).some(issue => issue.includes('catalogueSuggestions[0]'))).toBe(true);
    expect(buildStoreBuilderAssistantPlan(DEFAULT_STOREFRONT_THEME, response, undefined, [], '', 1)).toBeNull();
  });

  it('rejects using one directly uploaded photo for multiple unrelated product drafts', () => {
    const response = productDraftResponse();
    response.catalogueSuggestions[0].sourceImageAssetIds = [];
    response.catalogueSuggestions[0].sourceTextEvidence = null;
    response.catalogueSuggestions[0].imageIndex = 0;
    response.catalogueSuggestions.push({
      title: 'Unrelated accessory',
      description: 'An unrelated accessory guessed from the same uploaded image.',
      category: 'Accessories',
      tags: ['Accessory'],
      imageIndex: 0,
      sourceImageAssetIds: [],
      sourceTextEvidence: null,
      merchantChecks: ['Confirm the product identity and all commercial details.']
    });
    const issues = getStoreBuilderAssistantValidationIssues(response, [], '', 1);
    expect(issues.some(issue => issue.includes('a directly uploaded photo may support only one product draft'))).toBe(true);
  });

});
