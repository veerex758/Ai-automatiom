export type StorefrontThemePreset = 'atelier' | 'studio' | 'market' | 'luxe' | 'bold' | 'nature';
export type StorefrontStarterTemplateId = 'everyday-retail' | 'fashion-lifestyle' | 'food-grocery' | 'beauty-skincare' | 'electronics-gadgets' | 'home-living' | 'jewellery-accessories' | 'books-stationery';

export type StorefrontStarterTemplateVisual = {
  imageUrl: string;
  imageAlt: string;
  previewTitle: string;
  photographer: string;
  sourceUrl: string;
};

const unsplashPhoto = (photoId: string) =>
  `https://images.unsplash.com/${photoId}?auto=format&fit=crop&w=1800&q=82`;

/**
 * Licensed demonstration photography is rendered only in the template picker.
 * These URLs are never copied into a merchant theme, uploaded to store media,
 * or passed to the public storefront renderer.
 */
export const STOREFRONT_STARTER_TEMPLATE_VISUALS: Record<StorefrontStarterTemplateId, StorefrontStarterTemplateVisual> = {
  'everyday-retail': {
    imageUrl: unsplashPhoto('photo-1740803292374-1b167c1558b1'),
    imageAlt: 'A curated kitchenware and home-appliance retail display',
    previewTitle: 'Everyday finds, made simple.',
    photographer: 'Zoshua Colah',
    sourceUrl: 'https://unsplash.com/photos/a-room-filled-with-lots-of-different-types-of-microwaves-q2Cri6LS8iI'
  },
  'fashion-lifestyle': {
    imageUrl: unsplashPhoto('photo-1643935242152-bccdddd3b816'),
    imageAlt: 'A boutique rail displaying carefully styled clothing',
    previewTitle: 'Wear your story.',
    photographer: 'Adiel Gavish',
    sourceUrl: 'https://unsplash.com/photos/a-bunch-of-clothes-hanging-on-a-rack-7E-bTt8i28k'
  },
  'food-grocery': {
    imageUrl: unsplashPhoto('photo-1775830443507-2a047e6eb49a'),
    imageAlt: 'Fresh fruit and vegetables arranged in a grocery market',
    previewTitle: 'Fresh picks for every day.',
    photographer: 'Lucy Davis',
    sourceUrl: 'https://unsplash.com/photos/fresh-produce-displayed-in-a-grocery-store-kp_-_J3m8G8'
  },
  'beauty-skincare': {
    imageUrl: unsplashPhoto('photo-1771519902689-0a5c7be8efe6'),
    imageAlt: 'A clean, colourful arrangement of skincare and body-care bottles',
    previewTitle: 'A ritual worth keeping.',
    photographer: 'Andrew Davies',
    sourceUrl: 'https://unsplash.com/photos/three-colorful-pump-bottles-with-a-flower-EcatBSsexsw'
  },
  'electronics-gadgets': {
    imageUrl: unsplashPhoto('photo-1564286026068-768c72de7855'),
    imageAlt: 'Wireless headphones and a smartphone arranged for a product shoot',
    previewTitle: 'Smart choices, made easy.',
    photographer: "I'm Zion",
    sourceUrl: 'https://unsplash.com/photos/gray-and-black-headphones-beside-smartphone-Ww66l0QjKdA'
  },
  'home-living': {
    imageUrl: unsplashPhoto('photo-1768904228330-62196a0171d6'),
    imageAlt: 'A modern neutral living room with furniture and artwork',
    previewTitle: 'Make room for better living.',
    photographer: 'Puscas Adryan',
    sourceUrl: 'https://unsplash.com/photos/modern-living-room-with-a-large-white-sofa-and-artwork-JXFnfu15SgI'
  },
  'jewellery-accessories': {
    imageUrl: unsplashPhoto('photo-1793054733110-b22c822e97b6'),
    imageAlt: 'Gold jewellery arranged on a soft white fabric backdrop',
    previewTitle: 'Details that stay with you.',
    photographer: 'Diego Castañeda',
    sourceUrl: 'https://unsplash.com/photos/gold-jewelry-set-with-diamond-accents-Uv5_xs6IG9k'
  },
  'books-stationery': {
    imageUrl: unsplashPhoto('photo-1523634921619-37ce98c1877f'),
    imageAlt: 'An open book and stationery arranged on a desk',
    previewTitle: 'Find your next chapter.',
    photographer: 'Lauren Sauder',
    sourceUrl: 'https://unsplash.com/photos/flat-lay-photography-of-textbook-and-eyeglasses-6GPBVYLapYQ'
  }
};


export const STOREFRONT_ACCENTS = {
  forest: '#1d6548',
  ocean: '#245b78',
  clay: '#a94f35',
  plum: '#70456f',
  ink: '#252b35'
} as const;

export type StorefrontAccent = keyof typeof STOREFRONT_ACCENTS;
export type StorefrontSectionType = 'hero' | 'featured_products' | 'category_list' | 'promo_banner' | 'benefits' | 'faq' | 'footer' | 'image_gallery' | 'video' | 'testimonials' | 'split_content';
export type StorefrontBlockType = 'text' | 'button' | 'badge';
export type StorefrontPageTemplate = 'story' | 'contact' | 'faq' | 'policy';
export type StorefrontFont = 'sans' | 'serif' | 'rounded';
export type StorefrontButtonStyle = 'solid' | 'outline' | 'pill';
export type StorefrontContentWidth = 'standard' | 'wide' | 'narrow';
export type StorefrontBackground = 'white' | 'paper' | 'warm' | 'cool';
export type StorefrontSectionLayout = 'standard' | 'wide' | 'split' | 'contained';
export type StorefrontSectionSpacing = 'compact' | 'normal' | 'spacious';

export type StorefrontBrand = {
  logoAssetId: string | null;
  headingFont: StorefrontFont;
  bodyFont: StorefrontFont;
  buttonStyle: StorefrontButtonStyle;
  contentWidth: StorefrontContentWidth;
  background: StorefrontBackground;
};

export type StorefrontPage = {
  id: string;
  slug: string;
  title: string;
  body: string;
  template: StorefrontPageTemplate;
  enabled: boolean;
  blocks: StorefrontBlock[];
  background?: StorefrontBackground;
  contentWidth?: StorefrontContentWidth;
  seoTitle?: string;
  seoDescription?: string;
  canonicalUrl?: string;
  openGraphImageUrl?: string;
  indexingEnabled?: boolean;
};

export type StorefrontSeoSettings = {
  title: string;
  description: string;
  canonicalUrl: string;
  openGraphImageUrl: string;
  indexingEnabled: boolean;
};

export type StorefrontRedirect = {
  id: string;
  from: string;
  to: string;
  permanent: boolean;
};

export type StorefrontThemeRevision = {
  id: string;
  createdAt: string;
  label: string;
  theme: StorefrontTheme;
};

export type StorefrontBlock = {
  id: string;
  type: StorefrontBlockType;
  content: string;
  href?: string;
};

export type StorefrontSection = {
  id: string;
  type: StorefrontSectionType;
  enabled: boolean;
  title: string;
  body: string;
  buttonLabel: string;
  blocks: StorefrontBlock[];
  imageAssetId?: string | null;
  imageAlt?: string;
  layout?: StorefrontSectionLayout;
  spacing?: StorefrontSectionSpacing;
  galleryAssetIds?: string[];
  videoUrl?: string;
  marginTop?: number;
  marginBottom?: number;
  paddingTop?: number;
  paddingBottom?: number;
};

export type StorefrontThemeVariant = {
  id: string;
  name: string;
  preset: StorefrontThemePreset;
  accent: StorefrontAccent;
  brand: StorefrontBrand;
};

export type StorefrontTheme = {
  starterTemplateId?: StorefrontStarterTemplateId;
  preset: StorefrontThemePreset;
  accent: StorefrontAccent;
  heroTitle: string;
  heroSubtitle: string;
  showCategories: boolean;
  brand: StorefrontBrand;
  pages: StorefrontPage[];
  sections: StorefrontSection[];
  seo: StorefrontSeoSettings;
  redirects: StorefrontRedirect[];
  savedThemes?: StorefrontThemeVariant[];
};

export const DEFAULT_STOREFRONT_SECTIONS: StorefrontSection[] = [
  { id: 'hero-main', type: 'hero', enabled: true, title: 'Thoughtful finds. Easy ordering.', body: 'Discover the collection, choose what you love and check out securely.', buttonLabel: 'Explore the catalogue', blocks: [] },
  { id: 'category-list', type: 'category_list', enabled: true, title: 'Shop by category', body: 'Find what you are looking for.', buttonLabel: '', blocks: [] },
  { id: 'featured-products', type: 'featured_products', enabled: true, title: 'Available products', body: 'Explore products selected by this store.', buttonLabel: '', blocks: [] },
  { id: 'promo-banner', type: 'promo_banner', enabled: false, title: 'A little something for you', body: 'Discover the latest arrivals from our store.', buttonLabel: 'Explore products', blocks: [] },
  { id: 'benefits-strip', type: 'benefits', enabled: true, title: 'Shopping made simple', body: 'Local support and convenient Nigerian delivery.', buttonLabel: '', blocks: [
    { id: 'benefit-one', type: 'badge', content: 'Secure checkout' },
    { id: 'benefit-two', type: 'badge', content: 'Local delivery' },
    { id: 'benefit-three', type: 'badge', content: 'Helpful support' }
  ] },
  { id: 'faq-main', type: 'faq', enabled: false, title: 'Frequently asked questions', body: 'A few things customers often ask.', buttonLabel: '', blocks: [
    { id: 'faq-one', type: 'text', content: 'How do I place an order? Add products to your cart and follow the checkout steps.' },
    { id: 'faq-two', type: 'text', content: 'Which payment methods are available? Choose a supported payment option at checkout.' }
  ] },
  { id: 'footer-main', type: 'footer', enabled: true, title: 'Thank you for shopping with us.', body: 'We appreciate your support.', buttonLabel: '', blocks: [] }
];

export const DEFAULT_STOREFRONT_THEME: StorefrontTheme = {
  preset: 'atelier',
  accent: 'forest',
  heroTitle: 'Thoughtful finds. Easy ordering.',
  heroSubtitle: 'Discover the collection, choose what you love and check out securely.',
  showCategories: true,
  brand: { logoAssetId: null, headingFont: 'sans', bodyFont: 'sans', buttonStyle: 'solid', contentWidth: 'standard', background: 'white' },
  pages: [
    { id: 'page-about', slug: 'about', title: 'About us', body: 'Tell customers about your business, your story and what makes your products special.', template: 'story', enabled: false, blocks: [] },
    { id: 'page-contact', slug: 'contact', title: 'Contact us', body: 'Share the best way for customers to reach your team.', template: 'contact', enabled: false, blocks: [] },
    { id: 'page-shipping', slug: 'shipping', title: 'Shipping information', body: 'Explain delivery areas, dispatch timelines and how customers can track an order.', template: 'policy', enabled: false, blocks: [] },
    { id: 'page-returns', slug: 'returns', title: 'Returns and refunds', body: 'Explain your returns, exchanges and refund policy clearly.', template: 'policy', enabled: false, blocks: [] },
    { id: 'page-faq', slug: 'faq', title: 'Frequently asked questions', body: 'Answer common questions about products, ordering and delivery.', template: 'faq', enabled: false, blocks: [] }
  ],
  sections: DEFAULT_STOREFRONT_SECTIONS,
  seo: { title: '', description: '', canonicalUrl: '', openGraphImageUrl: '', indexingEnabled: true },
  redirects: []
};

const STOREFRONT_TEMPLATE_PREVIEW_IMAGE_PATHS = new Set(
  Object.values(STOREFRONT_STARTER_TEMPLATE_VISUALS).map((visual) => new URL(visual.imageUrl).pathname)
);

export type StorefrontStarterTemplate = {
  id: StorefrontStarterTemplateId;
  name: string;
  audience: string;
  description: string;
  setupNote: string;
  preset: StorefrontThemePreset;
  accent: StorefrontAccent;
  heroTitle: string;
  heroSubtitle: string;
  brand: StorefrontBrand;
  pages: StorefrontPage[];
  sections: StorefrontSection[];
};

function createStarterPages(copy: {
  about: string;
  contact: string;
  shipping: string;
  returns: string;
  faq: string;
}): StorefrontPage[] {
  return [
    { id: 'starter-about', slug: 'about', title: 'About us', body: copy.about, template: 'story', enabled: false, blocks: [] },
    { id: 'starter-contact', slug: 'contact', title: 'Contact', body: copy.contact, template: 'contact', enabled: false, blocks: [] },
    { id: 'starter-shipping', slug: 'shipping', title: 'Delivery information', body: copy.shipping, template: 'policy', enabled: false, blocks: [] },
    { id: 'starter-returns', slug: 'returns', title: 'Returns and refunds', body: copy.returns, template: 'policy', enabled: false, blocks: [] },
    { id: 'starter-faq', slug: 'faq', title: 'Frequently asked questions', body: copy.faq, template: 'faq', enabled: false, blocks: [] }
  ];
}

function createStarterSections(input: {
  heroTitle: string;
  heroSubtitle: string;
  heroButton: string;
  categoryTitle: string;
  categoryBody: string;
  productTitle: string;
  productBody: string;
  benefitsTitle: string;
  benefitsBody: string;
  benefits: [string, string, string];
  faqTitle: string;
  faqBody: string;
}): StorefrontSection[] {
  return [
    { id: 'starter-hero', type: 'hero', enabled: true, title: input.heroTitle, body: input.heroSubtitle, buttonLabel: input.heroButton, blocks: [], layout: 'wide', spacing: 'spacious' },
    { id: 'starter-categories', type: 'category_list', enabled: true, title: input.categoryTitle, body: input.categoryBody, buttonLabel: '', blocks: [], layout: 'standard', spacing: 'normal' },
    { id: 'starter-products', type: 'featured_products', enabled: true, title: input.productTitle, body: input.productBody, buttonLabel: '', blocks: [], layout: 'standard', spacing: 'spacious' },
    { id: 'starter-promo', type: 'promo_banner', enabled: false, title: 'Your next collection starts here', body: 'Add a promotion only when its offer and dates are confirmed.', buttonLabel: 'Explore products', blocks: [], layout: 'contained', spacing: 'normal' },
    { id: 'starter-benefits', type: 'benefits', enabled: true, title: input.benefitsTitle, body: input.benefitsBody, buttonLabel: '', blocks: input.benefits.map((content, index) => ({ id: 'starter-benefit-' + (index + 1), type: 'badge' as const, content })), layout: 'standard', spacing: 'normal' },
    { id: 'starter-faq', type: 'faq', enabled: false, title: input.faqTitle, body: input.faqBody, buttonLabel: '', blocks: [
      { id: 'starter-faq-one', type: 'text', content: 'Which payment options are available? Check the options shown at checkout.' },
      { id: 'starter-faq-two', type: 'text', content: 'How can I ask about an order? Add your verified customer-support contact details to the Contact page.' }
    ], layout: 'contained', spacing: 'normal' },
    { id: 'starter-footer', type: 'footer', enabled: true, title: 'Thanks for visiting.', body: 'Review your contact, delivery and policy details before publishing.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'normal' }
  ];
}

/**
 * Complete starter storefronts for common merchant categories. Templates contain
 * layout and neutral setup copy only; they never create products, prices,
 * inventory, reviews, delivery promises, policies or payment-provider settings.
 */
export const STOREFRONT_STARTER_TEMPLATES: StorefrontStarterTemplate[] = [
  {
    id: 'everyday-retail',
    name: 'Everyday Retail',
    audience: 'General shops, electronics, home goods and multi-category sellers',
    description: 'A flexible, product-first storefront with quick category discovery and clear purchase information.',
    setupNote: 'Best default for most new stores. Add your real categories, products, contact details and delivery policy.',
    preset: 'studio',
    accent: 'forest',
    heroTitle: 'Good finds for everyday living.',
    heroSubtitle: 'Browse the collection, compare product details and place your order in a few simple steps.',
    brand: { logoAssetId: null, headingFont: 'sans', bodyFont: 'sans', buttonStyle: 'solid', contentWidth: 'wide', background: 'white' },
    pages: createStarterPages({
      about: 'Introduce your business, what you sell and the customers you serve. Replace this guidance with details your customers can verify.',
      contact: 'Add the phone number, email address or social channel where customers can reach your team.',
      shipping: 'Add your confirmed delivery areas, available pickup options, fees and estimated delivery times. Keep this page unpublished until the details are accurate.',
      returns: 'Explain your approved return, exchange and refund conditions. Review these terms before enabling this page.',
      faq: 'Answer common questions about your products, ordering, payment options and customer support.'
    }),
    sections: createStarterSections({
      heroTitle: 'Good finds for everyday living.',
      heroSubtitle: 'Browse the collection, compare product details and place your order in a few simple steps.',
      heroButton: 'Shop the collection',
      categoryTitle: 'Shop by category',
      categoryBody: 'Help customers find the products they need.',
      productTitle: 'Explore the collection',
      productBody: 'Show products that are currently available to order.',
      benefitsTitle: 'A clearer way to shop',
      benefitsBody: 'Give customers the information they need before they place an order.',
      benefits: ['Clear product details', 'Available checkout options', 'Order support'],
      faqTitle: 'Questions before you order?',
      faqBody: 'Add answers to the questions your customers ask most often.'
    })
  },
  {
    id: 'fashion-lifestyle',
    name: 'Fashion & Lifestyle',
    audience: 'Clothing, shoes, accessories and lifestyle brands',
    description: 'An editorial, image-led layout that makes collections and product choices easy to explore.',
    setupNote: 'Upload your own approved product and campaign photography. Add accurate sizes, colours and variant details.',
    preset: 'atelier',
    accent: 'clay',
    heroTitle: 'Find your next favourite look.',
    heroSubtitle: 'Explore the collection, view product details and choose the options that suit you.',
    brand: { logoAssetId: null, headingFont: 'serif', bodyFont: 'sans', buttonStyle: 'pill', contentWidth: 'narrow', background: 'warm' },
    pages: createStarterPages({
      about: 'Tell the story of your label, the style you create and the people behind the business. Use only details that reflect your brand.',
      contact: 'Add your verified contact channels for product questions, sizing help and order support.',
      shipping: 'Publish your confirmed delivery locations, fees, dispatch estimates and pickup arrangements before enabling this page.',
      returns: 'State your actual exchange, return and refund conditions, including any item-specific restrictions.',
      faq: 'Answer questions about fit, product care, available options, ordering and customer support.'
    }),
    sections: [
      { id: 'fashion-hero', type: 'hero', enabled: true, title: 'Find your next favourite look.', body: 'Explore the collection, view product details and choose the options that suit you.', buttonLabel: 'Explore the collection', blocks: [], layout: 'wide', spacing: 'spacious' },
      { id: 'fashion-gallery', type: 'image_gallery', enabled: false, title: 'A closer look', body: 'Add your own product or campaign photography. Use images you own or have permission to publish.', buttonLabel: '', blocks: [], galleryAssetIds: [], layout: 'wide', spacing: 'spacious' },
      { id: 'fashion-categories', type: 'category_list', enabled: true, title: 'Explore the edit', body: 'Organise your collection so customers can browse with ease.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'normal' },
      { id: 'fashion-products', type: 'featured_products', enabled: true, title: 'Pieces to explore', body: 'Show current products with accurate options and prices.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'spacious' },
      { id: 'fashion-story', type: 'split_content', enabled: true, title: 'Your brand, your point of view', body: 'Introduce the inspiration behind your collection. Replace this text with your own brand story.', buttonLabel: 'Shop the edit', blocks: [], layout: 'split', spacing: 'spacious' },
      { id: 'fashion-benefits', type: 'benefits', enabled: true, title: 'Details that help you choose', body: 'Make product information and ordering steps easy to understand.', buttonLabel: '', blocks: [
        { id: 'fashion-benefit-1', type: 'badge', content: 'Product details' },
        { id: 'fashion-benefit-2', type: 'badge', content: 'Available options' },
        { id: 'fashion-benefit-3', type: 'badge', content: 'Order support' }
      ], layout: 'standard', spacing: 'normal' },
      { id: 'fashion-footer', type: 'footer', enabled: true, title: 'Wear what feels like you.', body: 'Add your verified contact and policy links before publishing.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'normal' }
    ]
  },
  {
    id: 'food-grocery',
    name: 'Food & Grocery',
    audience: 'Food stores, groceries, household essentials and neighbourhood markets',
    description: 'A fast-browsing layout that puts categories, product availability and ordering details first.',
    setupNote: 'Keep prices and stock updated. Add accurate pack sizes, ingredients or allergen information where relevant.',
    preset: 'market',
    accent: 'forest',
    heroTitle: 'Stock up on what you need.',
    heroSubtitle: 'Browse available essentials, check current product information and place an order when you are ready.',
    brand: { logoAssetId: null, headingFont: 'rounded', bodyFont: 'sans', buttonStyle: 'solid', contentWidth: 'wide', background: 'paper' },
    pages: createStarterPages({
      about: 'Introduce your store and the food or everyday essentials you offer. Add only sourcing and quality details you can confirm.',
      contact: 'Add the verified phone number, email address or social channel customers can use for product and order questions.',
      shipping: 'Set out your actual service areas, delivery availability, charges, collection options and time estimates before enabling this page.',
      returns: 'Explain your approved policy for returns, damaged items, substitutions and refunds. Make any food-safety restrictions clear.',
      faq: 'Answer common questions about availability, pack sizes, substitutions, ordering and customer support.'
    }),
    sections: createStarterSections({
      heroTitle: 'Stock up on what you need.',
      heroSubtitle: 'Browse available essentials, check current product information and place an order when you are ready.',
      heroButton: 'Browse products',
      categoryTitle: 'Browse by aisle',
      categoryBody: 'Group products into clear categories that make shopping quicker.',
      productTitle: 'Available today',
      productBody: 'Show current products, pack sizes and prices. Keep stock information up to date.',
      benefitsTitle: 'Simple, informed ordering',
      benefitsBody: 'Help customers check the details before adding items to their basket.',
      benefits: ['Current product details', 'Visible pack sizes', 'Order support'],
      faqTitle: 'Need help with your order?',
      faqBody: 'Add practical answers about product availability, substitutions and collection or delivery.'
    })

  },
  {
    id: 'beauty-skincare',
    name: 'Beauty & Skincare',
    audience: 'Skincare, cosmetics, haircare, fragrance and personal-care brands',
    description: 'A refined beauty storefront with editorial storytelling, clear product discovery and room for ingredient and routine guidance.',
    setupNote: 'Add verified ingredients, sizes, usage directions and product imagery. Do not publish treatment or medical claims unless they are properly substantiated.',
    preset: 'luxe',
    accent: 'plum',
    heroTitle: 'Make space for your kind of glow.',
    heroSubtitle: 'Explore considered beauty essentials, learn about each formula and choose the products that fit your routine.',
    brand: { logoAssetId: null, headingFont: 'serif', bodyFont: 'sans', buttonStyle: 'pill', contentWidth: 'narrow', background: 'warm' },
    pages: createStarterPages({
      about: 'Introduce your beauty brand, the products you make or curate and the principles behind your range. Keep ingredient, sourcing and formulation statements accurate and verifiable.',
      contact: 'Add your verified customer-care channels for product questions, ingredient enquiries and order support.',
      shipping: 'Publish only confirmed delivery locations, charges, dispatch estimates and collection options.',
      returns: 'Explain your approved returns and refunds process. Include any lawful hygiene-related restrictions clearly and fairly.',
      faq: 'Answer product-specific questions about ingredients, sizes, directions, storage and how customers can contact your team.'
    }),
    sections: [
      { id: 'beauty-hero', type: 'hero', enabled: true, title: 'Make space for your kind of glow.', body: 'Explore considered beauty essentials, learn about each formula and choose the products that fit your routine.', buttonLabel: 'Explore beauty', blocks: [{ id: 'beauty-hero-note', type: 'badge', content: 'Find the details that matter to you' }], layout: 'wide', spacing: 'spacious' },
      { id: 'beauty-categories', type: 'category_list', enabled: true, title: 'Find your routine', body: 'Organise products into clear groups such as skincare, haircare, bath and fragrance.', buttonLabel: '', blocks: [], layout: 'contained', spacing: 'normal' },
      { id: 'beauty-products', type: 'featured_products', enabled: true, title: 'Explore the collection', body: 'Display current products with accurate sizes, ingredients, options and prices.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'spacious' },
      { id: 'beauty-story', type: 'split_content', enabled: true, title: 'Thought behind every detail', body: 'Share the story behind your range, your approach to product selection and the details customers should know. Replace this guidance with your own verified brand story.', buttonLabel: 'Explore beauty', blocks: [], layout: 'split', spacing: 'spacious' },
      { id: 'beauty-gallery', type: 'image_gallery', enabled: false, title: 'Inside the collection', body: 'Add original product, texture or campaign photography that you own or have permission to publish.', buttonLabel: '', blocks: [], galleryAssetIds: [], layout: 'wide', spacing: 'spacious' },
      { id: 'beauty-benefits', type: 'benefits', enabled: true, title: 'Know what goes on your skin', body: 'Help shoppers make informed choices with transparent product information.', buttonLabel: '', blocks: [
        { id: 'beauty-benefit-1', type: 'badge', content: 'Ingredient information' },
        { id: 'beauty-benefit-2', type: 'badge', content: 'Clear product directions' },
        { id: 'beauty-benefit-3', type: 'badge', content: 'Customer-care support' }
      ], layout: 'standard', spacing: 'normal' },
      { id: 'beauty-faq', type: 'faq', enabled: false, title: 'A little more information', body: 'Add answers based on your actual products and customer questions.', buttonLabel: '', blocks: [
        { id: 'beauty-faq-one', type: 'text', content: 'Where can I find the ingredients? Review the ingredient information on the product detail page.' },
        { id: 'beauty-faq-two', type: 'text', content: 'How should I use this product? Follow the verified directions supplied for that specific product.' }
      ], layout: 'contained', spacing: 'normal' },
      { id: 'beauty-footer', type: 'footer', enabled: true, title: 'Your routine, your choice.', body: 'Add verified contact details and review every customer policy before publishing.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'normal' }
    ]
  },
  {
    id: 'electronics-gadgets',
    name: 'Electronics & Gadgets',
    audience: 'Phones, computers, accessories, home electronics and technology retailers',
    description: 'A crisp, specification-led shop that makes product discovery, compatibility and purchase details easy to scan.',
    setupNote: 'Add exact model numbers, condition, included accessories, compatibility, warranty terms and verified specifications for each product.',
    preset: 'bold',
    accent: 'ocean',
    heroTitle: 'Technology that fits your everyday.',
    heroSubtitle: 'Compare product details, check compatibility and explore the devices and accessories available in the store.',
    brand: { logoAssetId: null, headingFont: 'sans', bodyFont: 'sans', buttonStyle: 'solid', contentWidth: 'wide', background: 'cool' },
    pages: createStarterPages({
      about: 'Introduce your electronics business and the product categories you specialise in. State only supplier, authenticity, testing and support claims you can verify.',
      contact: 'Add your verified sales and support contacts for compatibility questions, product enquiries and order support.',
      shipping: 'List confirmed delivery areas, collection options, delivery charges and dispatch estimates.',
      returns: 'Explain your approved return and refund conditions. Make product-condition requirements and any applicable warranty process clear.',
      faq: 'Answer practical questions about product condition, compatibility, included accessories, setup and customer support.'
    }),
    sections: [
      { id: 'electronics-hero', type: 'hero', enabled: true, title: 'Technology that fits your everyday.', body: 'Compare product details, check compatibility and explore the devices and accessories available in the store.', buttonLabel: 'Browse technology', blocks: [{ id: 'electronics-hero-note', type: 'badge', content: 'Check specifications before ordering' }], layout: 'wide', spacing: 'spacious' },
      { id: 'electronics-categories', type: 'category_list', enabled: true, title: 'Browse departments', body: 'Separate phones, computers, audio, accessories and other product groups for faster discovery.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'normal' },
      { id: 'electronics-products', type: 'featured_products', enabled: true, title: 'Products in the store', body: 'Show current products with clear model names, condition, options and accurate specifications.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'spacious' },
      { id: 'electronics-benefits', type: 'benefits', enabled: true, title: 'Buy with the details in view', body: 'Make the information shoppers need easy to find before checkout.', buttonLabel: '', blocks: [
        { id: 'electronics-benefit-1', type: 'badge', content: 'Model and specification details' },
        { id: 'electronics-benefit-2', type: 'badge', content: 'Compatibility information' },
        { id: 'electronics-benefit-3', type: 'badge', content: 'Clear order support' }
      ], layout: 'wide', spacing: 'normal' },
      { id: 'electronics-guide', type: 'split_content', enabled: true, title: 'Choose with confidence', body: 'Explain how to compare models, check device compatibility and confirm what is included in the package. Replace this guidance with your own verified buying advice.', buttonLabel: 'Browse products', blocks: [], layout: 'split', spacing: 'spacious' },
      { id: 'electronics-faq', type: 'faq', enabled: false, title: 'Before you place an order', body: 'Add answers to the questions customers ask about devices and accessories.', buttonLabel: '', blocks: [
        { id: 'electronics-faq-one', type: 'text', content: 'How do I confirm compatibility? Compare the exact model and supported specifications listed on the product page.' },
        { id: 'electronics-faq-two', type: 'text', content: 'What comes in the box? Check the included-items list on the specific product before ordering.' }
      ], layout: 'contained', spacing: 'normal' },
      { id: 'electronics-footer', type: 'footer', enabled: true, title: 'The details make the difference.', body: 'Publish accurate specifications, customer contacts and policies before launch.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'normal' }
    ]
  },
  {
    id: 'home-living',
    name: 'Home & Living',
    audience: 'Furniture, décor, kitchenware, bedding, lighting and household goods',
    description: 'A warm, spacious storefront built around room inspiration, useful categories and well-presented product details.',
    setupNote: 'Add accurate dimensions, materials, care instructions, colour options and delivery limitations for bulky or fragile items.',
    preset: 'nature',
    accent: 'forest',
    heroTitle: 'Make room for better everyday living.',
    heroSubtitle: 'Discover pieces for your space, explore the details and find practical ideas for the way you live.',
    brand: { logoAssetId: null, headingFont: 'serif', bodyFont: 'sans', buttonStyle: 'solid', contentWidth: 'wide', background: 'paper' },
    pages: createStarterPages({
      about: 'Introduce your home and living business, the products you curate and the spaces or everyday needs you aim to serve.',
      contact: 'Add verified contact channels for dimensions, material questions, product availability and order support.',
      shipping: 'Set out confirmed delivery areas, handling or access limitations, collection options, charges and estimated delivery times.',
      returns: 'Explain your approved return and refund conditions, including the process for damaged or incorrect items.',
      faq: 'Answer common questions about measurements, materials, assembly, care, delivery and product availability.'
    }),
    sections: [
      { id: 'home-hero', type: 'hero', enabled: true, title: 'Make room for better everyday living.', body: 'Discover pieces for your space, explore the details and find practical ideas for the way you live.', buttonLabel: 'Explore home & living', blocks: [], layout: 'wide', spacing: 'spacious' },
      { id: 'home-gallery', type: 'image_gallery', enabled: false, title: 'Ideas for your space', body: 'Create a visual gallery with room scenes and product images you own or have permission to publish.', buttonLabel: '', blocks: [], galleryAssetIds: [], layout: 'wide', spacing: 'spacious' },
      { id: 'home-categories', type: 'category_list', enabled: true, title: 'Shop by space and purpose', body: 'Group furniture, décor, kitchen, lighting and other household collections into intuitive categories.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'normal' },
      { id: 'home-products', type: 'featured_products', enabled: true, title: 'Pieces for your home', body: 'Show available products with dimensions, materials, finishes and current prices.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'spacious' },
      { id: 'home-story', type: 'split_content', enabled: true, title: 'Designed around real spaces', body: 'Share practical styling ideas or explain the materials and details behind your range. Use only descriptions that accurately match your products.', buttonLabel: 'Explore home & living', blocks: [], layout: 'split', spacing: 'spacious' },
      { id: 'home-benefits', type: 'benefits', enabled: true, title: 'Useful details, considered choices', body: 'Give customers clear information to help plan a purchase for their space.', buttonLabel: '', blocks: [
        { id: 'home-benefit-1', type: 'badge', content: 'Dimensions and sizing' },
        { id: 'home-benefit-2', type: 'badge', content: 'Materials and care' },
        { id: 'home-benefit-3', type: 'badge', content: 'Delivery information' }
      ], layout: 'contained', spacing: 'normal' },
      { id: 'home-faq', type: 'faq', enabled: false, title: 'Planning your purchase?', body: 'Add practical answers about measurements, materials, assembly and delivery.', buttonLabel: '', blocks: [
        { id: 'home-faq-one', type: 'text', content: 'Where can I find dimensions? Check the measurements listed in the individual product details.' },
        { id: 'home-faq-two', type: 'text', content: 'How do I care for an item? Follow the care instructions provided for that specific material or product.' }
      ], layout: 'contained', spacing: 'normal' },
      { id: 'home-footer', type: 'footer', enabled: true, title: 'A little more comfort in every corner.', body: 'Add your verified contact, delivery and returns information before publishing.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'normal' }
    ]
  },
  {
    id: 'jewellery-accessories',
    name: 'Jewellery & Accessories',
    audience: 'Jewellery, watches, bags, eyewear and personal accessories',
    description: 'A polished, boutique-style layout that gives collections room to breathe and product details centre stage.',
    setupNote: 'Use original, permission-cleared product photography. Enter verified materials, dimensions, care guidance and any authenticity documentation you can provide.',
    preset: 'luxe',
    accent: 'clay',
    heroTitle: 'The finishing touch is yours.',
    heroSubtitle: 'Explore pieces and accessories, view the details and find the design that feels right for you.',
    brand: { logoAssetId: null, headingFont: 'serif', bodyFont: 'sans', buttonStyle: 'outline', contentWidth: 'narrow', background: 'warm' },
    pages: createStarterPages({
      about: 'Tell customers about your label, design point of view and the people behind the business. Avoid unverified material, origin or authenticity claims.',
      contact: 'Add verified channels for sizing, material, care and order questions.',
      shipping: 'Publish confirmed delivery areas, handling arrangements, charges and estimated delivery times.',
      returns: 'Explain approved return and refund conditions, including any item-specific restrictions.',
      faq: 'Answer questions about sizes, materials, product care, packaging and order support.'
    }),
    sections: [
      { id: 'jewellery-hero', type: 'hero', enabled: true, title: 'The finishing touch is yours.', body: 'Explore pieces and accessories, view the details and find the design that feels right for you.', buttonLabel: 'Discover the collection', blocks: [], layout: 'wide', spacing: 'spacious' },
      { id: 'jewellery-gallery', type: 'image_gallery', enabled: false, title: 'Details worth a closer look', body: 'Add original close-up photography that shows your products accurately.', buttonLabel: '', blocks: [], galleryAssetIds: [], layout: 'wide', spacing: 'spacious' },
      { id: 'jewellery-categories', type: 'category_list', enabled: true, title: 'Explore the collections', body: 'Organise jewellery, watches, bags and accessories into clear collections.', buttonLabel: '', blocks: [], layout: 'contained', spacing: 'normal' },
      { id: 'jewellery-products', type: 'featured_products', enabled: true, title: 'Selected pieces', body: 'Present current products with accurate materials, dimensions, options and prices.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'spacious' },
      { id: 'jewellery-story', type: 'split_content', enabled: true, title: 'A story in the details', body: 'Introduce your design inspiration and explain the materials and craftsmanship only where those claims are verified.', buttonLabel: 'Discover the collection', blocks: [], layout: 'split', spacing: 'spacious' },
      { id: 'jewellery-benefits', type: 'benefits', enabled: true, title: 'Know every detail', body: 'Give shoppers the information they need to make a considered choice.', buttonLabel: '', blocks: [
        { id: 'jewellery-benefit-1', type: 'badge', content: 'Materials and dimensions' },
        { id: 'jewellery-benefit-2', type: 'badge', content: 'Product-care guidance' },
        { id: 'jewellery-benefit-3', type: 'badge', content: 'Order assistance' }
      ], layout: 'standard', spacing: 'normal' },
      { id: 'jewellery-footer', type: 'footer', enabled: true, title: 'Made to make it yours.', body: 'Add verified brand, care, contact and policy details before launch.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'normal' }
    ]
  },
  {
    id: 'books-stationery',
    name: 'Books & Stationery',
    audience: 'Bookshops, educational supplies, office stationery and creative paper goods',
    description: 'A calm, reading-led storefront that organises titles and supplies into easy-to-browse collections.',
    setupNote: 'Add accurate titles, authors, editions, ISBNs where available, formats, age guidance and stationery specifications.',
    preset: 'atelier',
    accent: 'ink',
    heroTitle: 'Find something worth opening.',
    heroSubtitle: 'Browse books, learning essentials and creative supplies with clear details for every choice.',
    brand: { logoAssetId: null, headingFont: 'serif', bodyFont: 'sans', buttonStyle: 'solid', contentWidth: 'standard', background: 'paper' },
    pages: createStarterPages({
      about: 'Introduce your bookshop or stationery business, the subjects and categories you cover and the readers or customers you serve.',
      contact: 'Add verified contact details for title enquiries, edition questions, school or office supply requests and order support.',
      shipping: 'List confirmed delivery locations, collection options, charges and expected dispatch or delivery times.',
      returns: 'Explain your approved return and refund conditions for books, stationery and any other product types.',
      faq: 'Answer questions about editions, formats, availability, bulk enquiries, product specifications and customer support.'
    }),
    sections: [
      { id: 'books-hero', type: 'hero', enabled: true, title: 'Find something worth opening.', body: 'Browse books, learning essentials and creative supplies with clear details for every choice.', buttonLabel: 'Browse the shelves', blocks: [], layout: 'contained', spacing: 'spacious' },
      { id: 'books-categories', type: 'category_list', enabled: true, title: 'Browse by subject', body: 'Organise books by subject, age group or genre, and supplies by purpose.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'normal' },
      { id: 'books-products', type: 'featured_products', enabled: true, title: 'On the shelves', body: 'Show current titles and supplies with accurate editions, formats, authors and specifications.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'spacious' },
      { id: 'books-story', type: 'split_content', enabled: true, title: 'For curious minds and creative work', body: 'Share what your shop is about and how customers can discover the right books or supplies. Add only services and sourcing details your business actually offers.', buttonLabel: 'Browse the shelves', blocks: [], layout: 'split', spacing: 'spacious' },
      { id: 'books-benefits', type: 'benefits', enabled: true, title: 'The information readers need', body: 'Make it easy to check the details before choosing a title or supply.', buttonLabel: '', blocks: [
        { id: 'books-benefit-1', type: 'badge', content: 'Edition and format details' },
        { id: 'books-benefit-2', type: 'badge', content: 'Clear subject categories' },
        { id: 'books-benefit-3', type: 'badge', content: 'Helpful order support' }
      ], layout: 'standard', spacing: 'normal' },
      { id: 'books-gallery', type: 'image_gallery', enabled: false, title: 'A look inside the shop', body: 'Add original shelf, reading or stationery photography that you own or have permission to publish.', buttonLabel: '', blocks: [], galleryAssetIds: [], layout: 'wide', spacing: 'normal' },
      { id: 'books-faq', type: 'faq', enabled: false, title: 'Questions from readers', body: 'Add accurate answers about editions, availability and ordering.', buttonLabel: '', blocks: [
        { id: 'books-faq-one', type: 'text', content: 'How can I check the edition? Review the edition and format details on the product page.' },
        { id: 'books-faq-two', type: 'text', content: 'Can I ask about availability? Use the verified contact details on the Contact page.' }
      ], layout: 'contained', spacing: 'normal' },
      { id: 'books-footer', type: 'footer', enabled: true, title: 'Keep learning. Keep creating.', body: 'Add your verified contact and customer-policy links before publishing.', buttonLabel: '', blocks: [], layout: 'standard', spacing: 'normal' }
    ]
  }
];

export function applyStorefrontStarterTemplate(
  current: StorefrontTheme,
  templateId: StorefrontStarterTemplateId
): StorefrontTheme {
  const template = STOREFRONT_STARTER_TEMPLATES.find((item) => item.id === templateId);
  if (!template) return current;
  return {
    ...current,
    starterTemplateId: template.id,
    preset: template.preset,
    accent: template.accent,
    heroTitle: template.heroTitle,
    heroSubtitle: template.heroSubtitle,
    showCategories: true,
    brand: { ...template.brand },
    pages: template.pages.map((page) => ({ ...page, blocks: page.blocks.map((block) => ({ ...block })) })),
    sections: template.sections.map((section) => ({
      ...section,
      blocks: section.blocks.map((block) => ({ ...block })),
      ...(section.galleryAssetIds ? { galleryAssetIds: [...section.galleryAssetIds] } : {})
    }))
  };
}

type JsonRecord = Record<string, unknown>;

const SECTION_TYPES: StorefrontSectionType[] = [
  'hero', 'featured_products', 'category_list', 'promo_banner', 'benefits', 'faq', 'footer',
  'image_gallery', 'video', 'testimonials', 'split_content'
];
const BLOCK_TYPES: StorefrontBlockType[] = ['text', 'button', 'badge'];

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizeStorefrontHref(value: string): string | null {
  const href = value.trim();
  if (!href || href.length > 500 || /[\s"'<>]/.test(href)) return null;
  if (/^#[A-Za-z0-9_-]{1,80}$/.test(href)) return href;
  if (href.startsWith('/') && !href.startsWith('//') && !href.includes('\\')) return href;
  try {
    const url = new URL(href);
    if (url.protocol === 'https:' && !url.username && !url.password) return href;
  } catch {
    return null;
  }
  return null;
}

function safeSeoUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  if (!value) return true;
  try {
    const url = new URL(value);
    const isTemplatePreviewPhoto = url.hostname === 'images.unsplash.com'
      && STOREFRONT_TEMPLATE_PREVIEW_IMAGE_PATHS.has(url.pathname);
    return url.protocol === 'https:' && !url.username && !url.password && !isTemplatePreviewPhoto;
  } catch {
    return false;
  }
}

export function normalizeStorefrontRedirectPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 180 || !value.startsWith('/')
    || value.startsWith('//') || value.includes('\\') || /[?#\s\u0000-\u001f]/.test(value)
    || value.includes('..')) return null;
  if (value === '/') return value;
  return /^\/[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(value) ? value.toLowerCase() : null;
}

function parseStorefrontSeo(value: unknown): StorefrontSeoSettings | null {
  if (value === undefined) return DEFAULT_STOREFRONT_THEME.seo;
  if (!isRecord(value)) return null;
  const title = typeof value.title === 'string' ? value.title.trim() : '';
  const description = typeof value.description === 'string' ? value.description.trim() : '';
  const canonicalUrl = value.canonicalUrl === undefined ? '' : value.canonicalUrl;
  const openGraphImageUrl = value.openGraphImageUrl === undefined ? '' : value.openGraphImageUrl;
  if (title.length > 70 || description.length > 320
    || !safeSeoUrl(canonicalUrl) || !safeSeoUrl(openGraphImageUrl)
    || typeof value.indexingEnabled !== 'boolean') return null;
  return { title, description, canonicalUrl, openGraphImageUrl, indexingEnabled: value.indexingEnabled };
}

function parseStorefrontRedirects(value: unknown): StorefrontRedirect[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100) return null;
  const ids = new Set<string>();
  const sources = new Set<string>();
  const redirects: StorefrontRedirect[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.id !== 'string'
      || !/^[a-zA-Z0-9_-]{1,64}$/.test(entry.id) || ids.has(entry.id)
      || typeof entry.permanent !== 'boolean') return null;
    const from = normalizeStorefrontRedirectPath(entry.from);
    const to = normalizeStorefrontRedirectPath(entry.to);
    if (!from || !to || from === to || sources.has(from)) return null;
    ids.add(entry.id);
    sources.add(from);
    redirects.push({ id: entry.id, from, to, permanent: entry.permanent });
  }
  const destinations = new Map(redirects.map((item) => [item.from, item.to]));
  for (const item of redirects) {
    const visited = new Set<string>([item.from]);
    let target: string | undefined = item.to;
    while (target && destinations.has(target)) {
      if (visited.has(target)) return null;
      visited.add(target);
      target = destinations.get(target);
    }
  }
  return redirects;
}

function boundedString(value: unknown, min: number, max: number): value is string {
  return typeof value === 'string' && value.trim().length >= min && value.trim().length <= max;
}

const PAGE_TEMPLATES: StorefrontPageTemplate[] = ['story', 'contact', 'faq', 'policy'];
const FONT_OPTIONS: StorefrontFont[] = ['sans', 'serif', 'rounded'];
const BUTTON_STYLES: StorefrontButtonStyle[] = ['solid', 'outline', 'pill'];
const CONTENT_WIDTHS: StorefrontContentWidth[] = ['standard', 'wide', 'narrow'];
const BACKGROUNDS: StorefrontBackground[] = ['white', 'paper', 'warm', 'cool'];
const SECTION_LAYOUTS: StorefrontSectionLayout[] = ['standard', 'wide', 'split', 'contained'];
const SECTION_SPACING: StorefrontSectionSpacing[] = ['compact', 'normal', 'spacious'];
const THEME_PRESETS: StorefrontThemePreset[] = ['atelier', 'studio', 'market', 'luxe', 'bold', 'nature'];
const ASSET_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseBrand(value: unknown): StorefrontBrand | null {
  if (value === undefined) return DEFAULT_STOREFRONT_THEME.brand;
  if (!isRecord(value)) return null;
  const logoAssetId = value.logoAssetId === null || value.logoAssetId === undefined
    ? null
    : typeof value.logoAssetId === 'string' && ASSET_ID.test(value.logoAssetId) ? value.logoAssetId : undefined;
  if (logoAssetId === undefined
    || !FONT_OPTIONS.includes(value.headingFont as StorefrontFont)
    || !FONT_OPTIONS.includes(value.bodyFont as StorefrontFont)
    || !BUTTON_STYLES.includes(value.buttonStyle as StorefrontButtonStyle)
    || !CONTENT_WIDTHS.includes(value.contentWidth as StorefrontContentWidth)
    || !BACKGROUNDS.includes(value.background as StorefrontBackground)) return null;
  return {
    logoAssetId,
    headingFont: value.headingFont as StorefrontFont,
    bodyFont: value.bodyFont as StorefrontFont,
    buttonStyle: value.buttonStyle as StorefrontButtonStyle,
    contentWidth: value.contentWidth as StorefrontContentWidth,
    background: value.background as StorefrontBackground
  };
}

export function parseStorefrontPages(value: unknown): StorefrontPage[] | null {
  if (!Array.isArray(value) || value.length > 20) return null;
  const ids = new Set<string>();
  const slugs = new Set<string>();
  const pages: StorefrontPage[] = [];
  for (const entry of value) {
    if (!isRecord(entry)
      || typeof entry.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(entry.id) || ids.has(entry.id)
      || typeof entry.slug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.slug) || entry.slug.length > 48 || entry.slug === 'home' || slugs.has(entry.slug)
      || !boundedString(entry.title, 1, 90)
      || typeof entry.body !== 'string' || entry.body.trim().length > 3000
      || !PAGE_TEMPLATES.includes(entry.template as StorefrontPageTemplate)
      || typeof entry.enabled !== 'boolean'
      || (entry.background !== undefined && !BACKGROUNDS.includes(entry.background as StorefrontBackground))
      || (entry.contentWidth !== undefined && !CONTENT_WIDTHS.includes(entry.contentWidth as StorefrontContentWidth))
      || (entry.seoTitle !== undefined && (typeof entry.seoTitle !== 'string' || entry.seoTitle.trim().length > 70))
      || (entry.seoDescription !== undefined && (typeof entry.seoDescription !== 'string' || entry.seoDescription.trim().length > 320))
      || (entry.canonicalUrl !== undefined && !safeSeoUrl(entry.canonicalUrl))
      || (entry.openGraphImageUrl !== undefined && !safeSeoUrl(entry.openGraphImageUrl))
      || (entry.indexingEnabled !== undefined && typeof entry.indexingEnabled !== 'boolean')
      || !Array.isArray(entry.blocks) || entry.blocks.length > 12) return null;
    const blocks: StorefrontBlock[] = [];
    const blockIds = new Set<string>();
    for (const block of entry.blocks) {
      if (!isRecord(block) || typeof block.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(block.id)
        || blockIds.has(block.id) || !BLOCK_TYPES.includes(block.type as StorefrontBlockType)
        || !boundedString(block.content, 1, 1000)) return null;
      const href = block.type === 'button'
        ? normalizeStorefrontHref(typeof block.href === 'string' ? block.href : '#catalogue')
        : null;
      if (block.type === 'button' && !href) return null;
      blockIds.add(block.id);
      blocks.push({ id: block.id, type: block.type as StorefrontBlockType, content: block.content.trim(), ...(href ? { href } : {}) });
    }
    ids.add(entry.id);
    slugs.add(entry.slug);
    pages.push({
      id: entry.id, slug: entry.slug, title: entry.title.trim(), body: entry.body.trim(),
      template: entry.template as StorefrontPageTemplate, enabled: entry.enabled, blocks,
      ...(entry.background ? { background: entry.background as StorefrontBackground } : {}),
      ...(entry.contentWidth ? { contentWidth: entry.contentWidth as StorefrontContentWidth } : {}),
      ...(typeof entry.seoTitle === 'string' ? { seoTitle: entry.seoTitle.trim() } : {}),
      ...(typeof entry.seoDescription === 'string' ? { seoDescription: entry.seoDescription.trim() } : {}),
      ...(typeof entry.canonicalUrl === 'string' ? { canonicalUrl: entry.canonicalUrl } : {}),
      ...(typeof entry.openGraphImageUrl === 'string' ? { openGraphImageUrl: entry.openGraphImageUrl } : {}),
      ...(typeof entry.indexingEnabled === 'boolean' ? { indexingEnabled: entry.indexingEnabled } : {})
    });
  }
  return pages;
}

export function parseStorefrontSections(value: unknown): StorefrontSection[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 12) return null;
  const sectionIds = new Set<string>();
  const parsed: StorefrontSection[] = [];

  for (const entry of value) {
    if (!isRecord(entry)
      || typeof entry.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(entry.id)
      || sectionIds.has(entry.id)
      || !SECTION_TYPES.includes(entry.type as StorefrontSectionType)
      || typeof entry.enabled !== 'boolean'
      || !boundedString(entry.title, 1, 90)
      || typeof entry.body !== 'string' || entry.body.trim().length > 300
      || typeof entry.buttonLabel !== 'string' || entry.buttonLabel.trim().length > 40
      || !Array.isArray(entry.blocks) || entry.blocks.length > 8
      || (entry.imageAssetId !== undefined && entry.imageAssetId !== null && (typeof entry.imageAssetId !== 'string' || !ASSET_ID.test(entry.imageAssetId)))
      || (entry.imageAlt !== undefined && typeof entry.imageAlt !== 'string')
      || (entry.layout !== undefined && !SECTION_LAYOUTS.includes(entry.layout as StorefrontSectionLayout))
      || (entry.spacing !== undefined && !SECTION_SPACING.includes(entry.spacing as StorefrontSectionSpacing))
      || (entry.galleryAssetIds !== undefined && (!Array.isArray(entry.galleryAssetIds) || entry.galleryAssetIds.length > 8 || entry.galleryAssetIds.some((id) => typeof id !== 'string' || !ASSET_ID.test(id))))
      || (entry.videoUrl !== undefined && (typeof entry.videoUrl !== 'string' || entry.videoUrl.length > 500 || (entry.videoUrl !== '' && !normalizeStorefrontVideoUrl(entry.videoUrl))))
      || ['marginTop', 'marginBottom', 'paddingTop', 'paddingBottom'].some((key) => entry[key] !== undefined && (typeof entry[key] !== 'number' || !Number.isInteger(entry[key]) || (entry[key] as number) < 0 || (entry[key] as number) > 120))) return null;

    sectionIds.add(entry.id);
    const blockIds = new Set<string>();
    const blocks: StorefrontBlock[] = [];

    for (const block of entry.blocks) {
      if (!isRecord(block)
        || typeof block.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(block.id)
        || blockIds.has(block.id)
        || !BLOCK_TYPES.includes(block.type as StorefrontBlockType)
        || !boundedString(block.content, 1, 250)) return null;
      const href = block.type === 'button'
        ? normalizeStorefrontHref(typeof block.href === 'string' ? block.href : '#catalogue')
        : null;
      if (block.type === 'button' && !href) return null;
      blockIds.add(block.id);
      blocks.push({
        id: block.id,
        type: block.type as StorefrontBlockType,
        content: block.content.trim(),
        ...(href ? { href } : {})
      });
    }

    parsed.push({
      id: entry.id,
      type: entry.type as StorefrontSectionType,
      enabled: entry.enabled,
      title: entry.title.trim(),
      body: entry.body.trim(),
      buttonLabel: entry.buttonLabel.trim(),
      blocks,
      imageAssetId: entry.imageAssetId === null || entry.imageAssetId === undefined
        ? null
        : typeof entry.imageAssetId === 'string' && ASSET_ID.test(entry.imageAssetId) ? entry.imageAssetId : null,
      imageAlt: typeof entry.imageAlt === 'string' ? entry.imageAlt.trim().slice(0, 160) : '',
      layout: entry.layout === undefined ? 'standard' : entry.layout as StorefrontSectionLayout,
      spacing: entry.spacing === undefined ? 'normal' : entry.spacing as StorefrontSectionSpacing,
      galleryAssetIds: Array.isArray(entry.galleryAssetIds) ? entry.galleryAssetIds as string[] : [],
      videoUrl: typeof entry.videoUrl === 'string' ? entry.videoUrl.trim() : '',
      ...(typeof entry.marginTop === 'number' ? { marginTop: entry.marginTop } : {}),
      ...(typeof entry.marginBottom === 'number' ? { marginBottom: entry.marginBottom } : {}),
      ...(typeof entry.paddingTop === 'number' ? { paddingTop: entry.paddingTop } : {}),
      ...(typeof entry.paddingBottom === 'number' ? { paddingBottom: entry.paddingBottom } : {})
    });
  }

  if (!parsed.some((section) => section.type === 'featured_products' && section.enabled)) return null;
  return parsed;
}

export function getStorefrontThemeAssetIds(theme: StorefrontTheme): string[] {
  const assetIds = new Set<string>();
  if (theme.brand.logoAssetId) assetIds.add(theme.brand.logoAssetId);
  for (const section of theme.sections) {
    if (section.imageAssetId) assetIds.add(section.imageAssetId);
    for (const assetId of section.galleryAssetIds ?? []) assetIds.add(assetId);
  }
  return [...assetIds];
}

export function storefrontThemeReferencesAsset(theme: StorefrontTheme, assetId: string): boolean {
  return getStorefrontThemeAssetIds(theme).includes(assetId);
}

export function normalizeStorefrontVideoUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (url.hostname === 'youtu.be') {
      const id = url.pathname.slice(1).split('/')[0];
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
    }
    if (url.hostname === 'www.youtube.com' || url.hostname === 'youtube.com' || url.hostname === 'm.youtube.com') {
      const id = url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.startsWith('/embed/') ? url.pathname.split('/')[2] : '';
      return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
    }
    if (url.hostname === 'vimeo.com' || url.hostname === 'www.vimeo.com' || url.hostname === 'player.vimeo.com') {
      const id = url.pathname.split('/').filter(Boolean).pop() ?? '';
      return /^\d{6,12}$/.test(id) ? `https://player.vimeo.com/video/${id}` : null;
    }
  } catch { return null; }
  return null;
}

export function createStorefrontSection(type: StorefrontSectionType, id: string): StorefrontSection {
  const defaults: Record<StorefrontSectionType, Omit<StorefrontSection, 'id'>> = {
    hero: { type: 'hero', enabled: true, title: 'Your store, your style', body: 'Introduce your business to customers.', buttonLabel: 'Explore products', blocks: [] },
    featured_products: { type: 'featured_products', enabled: true, title: 'Featured products', body: 'Explore our collection.', buttonLabel: '', blocks: [] },
    category_list: { type: 'category_list', enabled: true, title: 'Shop by category', body: 'Browse the collection.', buttonLabel: '', blocks: [] },
    promo_banner: { type: 'promo_banner', enabled: true, title: 'A special offer', body: 'Discover something new today.', buttonLabel: 'Shop now', blocks: [] },
    benefits: { type: 'benefits', enabled: true, title: 'Why shop with us', body: 'A better way to shop locally.', buttonLabel: '', blocks: [
      { id: id + '-benefit-1', type: 'badge', content: 'Secure checkout' },
      { id: id + '-benefit-2', type: 'badge', content: 'Local delivery' }
    ] },
    faq: { type: 'faq', enabled: true, title: 'Questions and answers', body: 'Helpful information for shoppers.', buttonLabel: '', blocks: [
      { id: id + '-faq-1', type: 'text', content: 'How do I order? Add products to your cart and continue to checkout.' }
    ] },
    footer: { type: 'footer', enabled: true, title: 'Thank you for visiting', body: 'We appreciate your business.', buttonLabel: '', blocks: [] },
    image_gallery: { type: 'image_gallery', enabled: true, title: 'A closer look', body: 'Explore more views from our collection.', buttonLabel: '', blocks: [], galleryAssetIds: [] },
    video: { type: 'video', enabled: true, title: 'See it in action', body: 'A short introduction to our brand.', buttonLabel: '', blocks: [], videoUrl: '' },
    testimonials: { type: 'testimonials', enabled: true, title: 'What customers say', body: 'Real feedback from our community.', buttonLabel: '', blocks: [{ id: id + '-quote-1', type: 'text', content: '“Excellent service and a lovely experience.” — Customer' }] },
    split_content: { type: 'split_content', enabled: true, title: 'Made with care', body: 'Tell customers what makes your products different.', buttonLabel: 'Explore products', blocks: [] }
  };
  return { id, ...defaults[type] };
}

export function saveStorefrontThemeVariant(theme: StorefrontTheme, name: string, id: string): StorefrontTheme {
  const cleanName = name.trim().slice(0, 60);
  const variants = theme.savedThemes ?? [];
  if (!cleanName || variants.length >= 8 || variants.some((variant) => variant.name.toLowerCase() === cleanName.toLowerCase())) return theme;
  return {
    ...theme,
    savedThemes: [...variants, { id, name: cleanName, preset: theme.preset, accent: theme.accent, brand: { ...theme.brand } }]
  };
}

export function duplicateStorefrontThemeVariant(theme: StorefrontTheme, sourceId: string, name: string, id: string): StorefrontTheme {
  const source = (theme.savedThemes ?? []).find((variant) => variant.id === sourceId);
  if (!source || (theme.savedThemes ?? []).length >= 8) return theme;
  const existingNames = new Set((theme.savedThemes ?? []).map((variant) => variant.name.toLowerCase()));
  const baseName = name.trim().slice(0, 52);
  if (!baseName) return theme;
  let uniqueName = baseName;
  let suffix = 2;
  while (existingNames.has(uniqueName.toLowerCase())) {
    uniqueName = (baseName.slice(0, 54 - String(suffix).length) + ' (' + suffix + ')').slice(0, 60);
    suffix += 1;
  }
  return {
    ...theme,
    savedThemes: [...(theme.savedThemes ?? []), { ...source, id, name: uniqueName, brand: { ...source.brand } }]
  };
}

export function removeStorefrontThemeVariant(theme: StorefrontTheme, id: string): StorefrontTheme {
  const variants = theme.savedThemes ?? [];
  if (!variants.some((variant) => variant.id === id)) return theme;
  return { ...theme, savedThemes: variants.filter((variant) => variant.id !== id) };
}

export function applyStorefrontThemeVariant(theme: StorefrontTheme, id: string): StorefrontTheme {
  const variant = (theme.savedThemes ?? []).find((item) => item.id === id);
  if (!variant) return theme;
  return { ...theme, preset: variant.preset, accent: variant.accent, brand: { ...variant.brand }, pages: theme.pages, sections: theme.sections };
}

export function moveStorefrontSection(sections: StorefrontSection[], from: number, to: number): StorefrontSection[] {
  if (from < 0 || to < 0 || from >= sections.length || to >= sections.length || from === to) return sections;
  const next = [...sections];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export function parseStorefrontTheme(value: unknown): StorefrontTheme | null {
  if (!isRecord(value)) return null;
  const preset = value.preset;
  const accent = value.accent;
  const heroTitle = typeof value.heroTitle === 'string' ? value.heroTitle.trim() : '';
  const heroSubtitle = typeof value.heroSubtitle === 'string' ? value.heroSubtitle.trim() : '';
  const sections = value.sections === undefined
    ? parseStorefrontSections(DEFAULT_STOREFRONT_SECTIONS.map((section) => section.type === 'hero'
        ? { ...section, title: heroTitle, body: heroSubtitle }
        : section))
    : parseStorefrontSections(value.sections);
  const brand = parseBrand(value.brand);
  const pages = value.pages === undefined ? DEFAULT_STOREFRONT_THEME.pages : parseStorefrontPages(value.pages);
  const seo = parseStorefrontSeo(value.seo);
  const redirects = parseStorefrontRedirects(value.redirects);

  if (typeof preset !== 'string' || !THEME_PRESETS.includes(preset as StorefrontThemePreset)) return null;
  if (typeof accent !== 'string' || !Object.prototype.hasOwnProperty.call(STOREFRONT_ACCENTS, accent)) return null;
  if (heroTitle.length < 4 || heroTitle.length > 90 || heroSubtitle.length < 10 || heroSubtitle.length > 220) return null;
  if (typeof value.showCategories !== 'boolean' || !sections || !brand || !pages || !seo || !redirects) return null;

  const starterTemplateId = value.starterTemplateId === undefined ? undefined : value.starterTemplateId;
  if (starterTemplateId !== undefined && ![
    'everyday-retail', 'fashion-lifestyle', 'food-grocery', 'beauty-skincare',
    'electronics-gadgets', 'home-living', 'jewellery-accessories', 'books-stationery'
  ].includes(String(starterTemplateId))) return null;

  const savedThemesValue = value.savedThemes === undefined ? [] : value.savedThemes;
  if (!Array.isArray(savedThemesValue) || savedThemesValue.length > 8) return null;
  const savedThemes: StorefrontThemeVariant[] = [];
  const savedThemeIds = new Set<string>();
  const savedThemeNames = new Set<string>();
  for (const entry of savedThemesValue) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(entry.id)
      || savedThemeIds.has(entry.id) || !boundedString(entry.name, 1, 60)
      || savedThemeNames.has(entry.name.trim().toLowerCase())
      || typeof entry.preset !== 'string' || !THEME_PRESETS.includes(entry.preset as StorefrontThemePreset)
      || typeof entry.accent !== 'string' || !Object.prototype.hasOwnProperty.call(STOREFRONT_ACCENTS, entry.accent)) return null;
    const variantBrand = parseBrand(entry.brand);
    if (!variantBrand) return null;
    savedThemeIds.add(entry.id);
    savedThemeNames.add(entry.name.trim().toLowerCase());
    savedThemes.push({ id: entry.id, name: entry.name.trim(), preset: entry.preset as StorefrontThemePreset, accent: entry.accent as StorefrontAccent, brand: variantBrand });
  }
  return { ...(starterTemplateId ? { starterTemplateId: starterTemplateId as StorefrontStarterTemplateId } : {}), preset: preset as StorefrontThemePreset, accent: accent as StorefrontAccent, heroTitle, heroSubtitle, showCategories: value.showCategories, brand, pages, sections, seo, redirects, savedThemes };
}

export function parseStorefrontThemeJson(value: string): StorefrontTheme | null {
  if (value.length > 200000) return null;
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

export function getStorefrontDraftTheme(settings: unknown, storeId: string): StorefrontTheme {
  if (isRecord(settings) && isRecord(settings.storefrontDrafts)) {
    const draft = parseStorefrontTheme(settings.storefrontDrafts[storeId]);
    if (draft) return draft;
  }
  return getStorefrontTheme(settings, storeId);
}

export function hasStorefrontThemeDraft(settings: unknown, storeId: string): boolean {
  return isRecord(settings)
    && isRecord(settings.storefrontDrafts)
    && parseStorefrontTheme(settings.storefrontDrafts[storeId]) !== null;
}


export function getStorefrontThemeRevisions(settings: unknown, storeId: string): StorefrontThemeRevision[] {
  if (!isRecord(settings) || !isRecord(settings.storefrontThemeHistory)) return [];
  const value = settings.storefrontThemeHistory[storeId];
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.createdAt !== 'string'
      || typeof entry.label !== 'string') return [];
    const theme = parseStorefrontTheme(entry.theme);
    return theme ? [{ id: entry.id, createdAt: entry.createdAt, label: entry.label.slice(0, 80), theme }] : [];
  }).slice(0, 20);
}

export type StorefrontThemeConcurrencyState = {
  published: unknown;
  draft: unknown;
  history: unknown[];
};

/** Only this store's theme heads/history cross the browser boundary. */
export function getStorefrontThemeConcurrencyState(
  settings: unknown,
  storeId: string
): StorefrontThemeConcurrencyState {
  if (!isRecord(settings)) return { published: null, draft: null, history: [] };
  const storefronts = isRecord(settings.storefronts) ? settings.storefronts : {};
  const drafts = isRecord(settings.storefrontDrafts) ? settings.storefrontDrafts : {};
  const historyByStore = isRecord(settings.storefrontThemeHistory) ? settings.storefrontThemeHistory : {};
  const published = storefronts[storeId] ?? null;
  const draft = drafts[storeId] ?? null;
  const historyValue = historyByStore[storeId];
  return {
    published,
    draft,
    history: Array.isArray(historyValue) ? historyValue : []
  };
}

/** Create a user-named snapshot of the current editor theme. */
export function createStorefrontThemeRevisionSettings(
  currentSettings: unknown,
  storeId: string,
  theme: StorefrontTheme,
  revisionId: string,
  createdAt: string,
  label: string
): JsonRecord {
  const cleanLabel = label.trim().slice(0, 80);
  if (cleanLabel.length < 1) return isRecord(currentSettings) ? { ...currentSettings } : {};
  const settings: JsonRecord = isRecord(currentSettings) ? { ...currentSettings } : {};
  return appendStorefrontRevision(settings, storeId, theme, revisionId, createdAt, cleanLabel);
}

/** Human-readable, bounded summary used by publication history and rollback audit. */
export function summarizeStorefrontThemeChanges(
  previous: StorefrontTheme,
  next: StorefrontTheme
): string[] {
  const changes: string[] = [];
  if (previous.preset !== next.preset || previous.accent !== next.accent) changes.push('Theme style or colour palette changed');
  if (previous.heroTitle !== next.heroTitle || previous.heroSubtitle !== next.heroSubtitle) changes.push('Homepage headline or description changed');
  if (JSON.stringify(previous.brand) !== JSON.stringify(next.brand)) changes.push('Brand identity, typography or layout changed');
  if (JSON.stringify(previous.sections) !== JSON.stringify(next.sections)) changes.push('Homepage sections or content changed');
  if (JSON.stringify(previous.pages) !== JSON.stringify(next.pages)) changes.push('Store pages or page visibility changed');
  if (JSON.stringify(previous.seo) !== JSON.stringify(next.seo)) changes.push('SEO and social sharing settings changed');
  if (JSON.stringify(previous.redirects) !== JSON.stringify(next.redirects)) changes.push('URL redirects changed');
  if (JSON.stringify(previous.savedThemes ?? []) !== JSON.stringify(next.savedThemes ?? [])) changes.push('Saved theme library changed');
  return changes.slice(0, 30);
}

function appendStorefrontRevision(
  settings: JsonRecord,
  storeId: string,
  theme: StorefrontTheme | null,
  id: string,
  createdAt: string,
  label: string
): JsonRecord {
  if (!theme) return settings;
  const history: JsonRecord = isRecord(settings.storefrontThemeHistory) ? { ...settings.storefrontThemeHistory } : {};
  const existing = getStorefrontThemeRevisions(settings, storeId);
  const revision: StorefrontThemeRevision = { id, createdAt, label: label.slice(0, 80), theme };
  history[storeId] = [revision, ...existing.filter((item) => item.id !== id)].slice(0, 20);
  return { ...settings, storefrontThemeHistory: history };
}

export function saveStorefrontThemeSettings(
  currentSettings: unknown, storeId: string, theme: StorefrontTheme, revisionId: string, createdAt: string
): JsonRecord {
  let settings: JsonRecord = isRecord(currentSettings) ? { ...currentSettings } : {};
  const drafts = isRecord(settings.storefrontDrafts) ? settings.storefrontDrafts : {};
  const storefronts = isRecord(settings.storefronts) ? settings.storefronts : {};
  const previous = parseStorefrontTheme(drafts[storeId]) ?? parseStorefrontTheme(storefronts[storeId]) ?? DEFAULT_STOREFRONT_THEME;
  settings = appendStorefrontRevision(settings, storeId, previous, revisionId, createdAt, 'Before save');
  const nextDrafts: JsonRecord = isRecord(settings.storefrontDrafts) ? { ...settings.storefrontDrafts } : {};
  return { ...settings, storefrontDrafts: { ...nextDrafts, [storeId]: theme } };
}

export function restoreStorefrontThemeRevisionSettings(
  currentSettings: unknown, storeId: string, revisionId: string, newRevisionId: string, createdAt: string
): JsonRecord | null {
  const revisions = getStorefrontThemeRevisions(currentSettings, storeId);
  const selected = revisions.find((revision) => revision.id === revisionId);
  if (!selected) return null;
  let settings: JsonRecord = isRecord(currentSettings) ? { ...currentSettings } : {};
  const drafts = isRecord(settings.storefrontDrafts) ? settings.storefrontDrafts : {};
  const currentDraft = parseStorefrontTheme(drafts[storeId]) ?? (isRecord(settings.storefronts) ? parseStorefrontTheme(settings.storefronts[storeId]) : null);
  settings = appendStorefrontRevision(settings, storeId, currentDraft, newRevisionId, createdAt, 'Before restore');
  const nextDrafts: JsonRecord = isRecord(settings.storefrontDrafts) ? { ...settings.storefrontDrafts } : {};
  return { ...settings, storefrontDrafts: { ...nextDrafts, [storeId]: selected.theme } };
}

export function updateStorefrontThemeSettings(
  currentSettings: unknown,
  storeId: string,
  theme: StorefrontTheme
): JsonRecord {
  const settings: JsonRecord = isRecord(currentSettings) ? { ...currentSettings } : {};
  const drafts: JsonRecord = isRecord(settings.storefrontDrafts) ? { ...settings.storefrontDrafts } : {};
  return { ...settings, storefrontDrafts: { ...drafts, [storeId]: theme } };
}

export function publishStorefrontThemeSettings(
  currentSettings: unknown, storeId: string, revisionId = 'publish-' + storeId, createdAt = new Date().toISOString()
): JsonRecord | null {
  if (!isRecord(currentSettings) || !isRecord(currentSettings.storefrontDrafts)) return null;
  const theme = parseStorefrontTheme(currentSettings.storefrontDrafts[storeId]);
  if (!theme) return null;

  let settings: JsonRecord = isRecord(currentSettings) ? { ...currentSettings } : {};
  const storefronts: JsonRecord = isRecord(settings.storefronts) ? { ...settings.storefronts } : {};
  settings = appendStorefrontRevision(settings, storeId, parseStorefrontTheme(storefronts[storeId]) ?? DEFAULT_STOREFRONT_THEME, revisionId, createdAt, 'Before publish');
  const nextStorefronts: JsonRecord = isRecord(settings.storefronts) ? { ...settings.storefronts } : {};
  const drafts: JsonRecord = isRecord(settings.storefrontDrafts) ? { ...settings.storefrontDrafts } : {};
  delete drafts[storeId];

  return { ...settings, storefronts: { ...nextStorefronts, [storeId]: theme }, storefrontDrafts: drafts };
}
