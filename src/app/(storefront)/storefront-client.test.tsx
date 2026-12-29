// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import StorefrontClient from './storefront-client';
import { formatMinorAmount } from '@/lib/money';
import { DEFAULT_STOREFRONT_THEME } from '@/lib/storefront-theme';

const storageData = new Map<string, string>();
const localStorageMock: Storage = {
  get length() { return storageData.size; },
  clear: () => storageData.clear(),
  getItem: (key) => storageData.get(String(key)) ?? null,
  key: (index) => Array.from(storageData.keys())[index] ?? null,
  removeItem: (key) => storageData.delete(String(key)),
  setItem: (key, value) => storageData.set(String(key), String(value))
};

beforeEach(() => {
  storageData.clear();
  Object.defineProperty(window, 'localStorage', { configurable: true, value: localStorageMock });
});
afterEach(() => cleanup());

const catalog = {
  workspace: { slug: 'northstar', name: 'Northstar Retail', currency: 'NGN' },
  store: { id: 'store-1', name: 'Northstar Store', slug: 'main' },
  delivery_rates: [
    { state: 'LAGOS', delivery_fee_minor: 125000, estimated_days_min: 1, estimated_days_max: 3 }
  ],
  products: [
    {
      id: 'product-1',
      title: 'Everyday Trainers',
      description: 'Lightweight everyday footwear.',
      category: 'Footwear',
      tags: ['New Arrival', 'Sale'],
      variants: [
        {
          id: 'variant-1',
          title: 'Default',
          price_minor: 250000,
          currency: 'NGN',
          in_stock: true
        }
      ]
    }
  ]
};

describe('customer storefront cart', () => {
  it('adds and removes quantities and recalculates the displayed subtotal', () => {
    render(<StorefrontClient catalog={catalog} />);

    expect(screen.getByText('Your cart · 0')).toBeTruthy();
    expect(screen.getByText('Your cart is empty.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Add +' }));
    expect(screen.getByText('Your cart · 1')).toBeTruthy();
    expect(screen.getAllByText(formatMinorAmount(250000, 'NGN')).length).toBeGreaterThan(1);

    fireEvent.click(screen.getByRole('button', { name: 'Add one Everyday Trainers' }));
    expect(screen.getByText('Your cart · 2')).toBeTruthy();
    expect(screen.getByTestId('storefront-subtotal').textContent).toBe(formatMinorAmount(500000, 'NGN'));

    fireEvent.click(screen.getByRole('button', { name: 'Remove one Everyday Trainers' }));
    expect(screen.getByText('Your cart · 1')).toBeTruthy();
    expect(screen.getAllByText(formatMinorAmount(250000, 'NGN')).length).toBeGreaterThan(1);
  });

  it('does not invent a delivery fee before a live courier quote is selected', () => {
    render(<StorefrontClient catalog={catalog} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add +' }));
    fireEvent.change(screen.getByLabelText('Delivery state'), { target: { value: 'LAGOS' } });

    expect(screen.getByText('Get a live quote below')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Select a live courier quote first/ }).hasAttribute('disabled')).toBe(true);
  });

  it('removes a cart line when quantity reaches zero', () => {
    render(<StorefrontClient catalog={catalog} />);

    fireEvent.click(screen.getByRole('button', { name: 'Add +' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove one Everyday Trainers' }));

    expect(screen.getByText('Your cart · 0')).toBeTruthy();
    expect(screen.getByText('Your cart is empty.')).toBeTruthy();
  });

  it('searches products by name, description and variant name without removing cart lines', () => {
    render(<StorefrontClient catalog={catalog} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add +' }));
    const search = screen.getByRole('searchbox', { name: 'Search products' });

    fireEvent.change(search, { target: { value: 'Everyday' } });
    expect(screen.getByRole('heading', { name: 'Everyday Trainers' })).toBeTruthy();

    fireEvent.change(search, { target: { value: 'footwear' } });
    expect(screen.getByRole('heading', { name: 'Everyday Trainers' })).toBeTruthy();

    fireEvent.change(search, { target: { value: 'Default' } });
    expect(screen.getByRole('heading', { name: 'Everyday Trainers' })).toBeTruthy();
    expect(screen.getByText('Your cart · 1')).toBeTruthy();

    fireEvent.change(search, { target: { value: 'not found' } });
    expect(screen.getByText('No matching products')).toBeTruthy();
    expect(screen.getByText('Your cart · 1')).toBeTruthy();
  });


  it('filters the public catalogue by category and searches product tags', () => {
    const secondProduct = {
      id: 'product-2',
      title: 'Travel Bottle',
      description: 'Reusable water bottle.',
      category: 'Accessories',
      tags: ['Gift', 'Travel'],
      variants: [{ id: 'variant-2', title: 'Steel', price_minor: 850000, currency: 'NGN', in_stock: true }]
    };
    render(<StorefrontClient catalog={{ ...catalog, products: [...catalog.products, secondProduct] }} />);

    expect(screen.getByRole('heading', { name: 'Everyday Trainers' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Travel Bottle' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Footwear' }));
    expect(screen.getByRole('heading', { name: 'Everyday Trainers' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Travel Bottle' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'All categories' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search products' }), { target: { value: 'gift' } });
    expect(screen.getByRole('heading', { name: 'Travel Bottle' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Everyday Trainers' })).toBeNull();
  });

  it('filters the live catalogue by a published merchant collection', () => {
    const secondProduct = {
      id: 'product-2',
      title: 'Travel Bottle',
      description: 'Reusable water bottle.',
      category: 'Accessories',
      tags: ['Gift', 'Travel'],
      variants: [{ id: 'variant-2', title: 'Steel', price_minor: 850000, currency: 'NGN', in_stock: true }]
    };
    render(<StorefrontClient catalog={{
      ...catalog,
      products: [...catalog.products, secondProduct],
      collections: [{ id: 'collection-1', name: 'New arrivals', slug: 'new-arrivals', description: 'Latest products', product_ids: ['product-2'] }]
    }} />);

    expect(screen.getByRole('heading', { name: 'Everyday Trainers' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Travel Bottle' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New arrivals' }));
    expect(screen.getByRole('heading', { name: 'Travel Bottle' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Everyday Trainers' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'All products' }));
    expect(screen.getByRole('heading', { name: 'Everyday Trainers' })).toBeTruthy();
  });

  it('renders merchant-edited homepage copy and respects category visibility', () => {
    render(<StorefrontClient catalog={{
      ...catalog,
      theme: {
        ...DEFAULT_STOREFRONT_THEME,
        preset: 'market',
        accent: 'clay',
        heroTitle: 'Made for everyday living',
        heroSubtitle: 'Discover useful products from a local Nigerian business.',
        showCategories: false,
        sections: DEFAULT_STOREFRONT_THEME.sections.map((section) => section.type === 'hero'
          ? { ...section, title: 'Made for everyday living', body: 'Discover useful products from a local Nigerian business.' }
          : section)
      }
    }} />);

    expect(screen.getByRole('heading', { name: 'Made for everyday living' })).toBeTruthy();
    expect(screen.getByText('Discover useful products from a local Nigerian business.')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Filter by category' })).toBeNull();
  });

  it('renders the merchant-configured section order and hides disabled sections', () => {
    const sections = DEFAULT_STOREFRONT_THEME.sections.map((section) => {
      if (section.type === 'hero') return { ...section, title: 'Merchant homepage headline' };
      if (section.type === 'benefits') return {
        ...section,
        title: 'Why customers shop here',
        blocks: [
          { id: 'benefit-badge', type: 'badge' as const, content: 'Merchant-approved benefit' },
          { id: 'benefit-button', type: 'button' as const, content: 'Browse the collection', href: '/collections/new' }
        ]
      };
      if (section.type === 'promo_banner') return { ...section, enabled: false, title: 'Hidden promotion' };
      return section;
    });
    const { container } = render(<StorefrontClient catalog={{
      ...catalog,
      theme: { ...DEFAULT_STOREFRONT_THEME, sections }
    }} />);

    const page = container.querySelector('.storefront-page-sections');
    expect(page).toBeTruthy();
    expect(page?.textContent?.indexOf('Merchant homepage headline')).toBeLessThan(
      page?.textContent?.indexOf('Why customers shop here') ?? -1
    );
    expect(screen.getByText('Merchant-approved benefit')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Browse the collection ↗' }).getAttribute('href')).toBe('/collections/new');
    expect(screen.queryByText('Hidden promotion')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Everyday Trainers' })).toBeTruthy();
  });

  it('renders merchant logo, uploaded section imagery and enabled custom-page navigation', () => {
    const logoId = '11111111-1111-4111-8111-111111111111';
    const heroImageId = '22222222-2222-4222-8222-222222222222';
    const theme = {
      ...DEFAULT_STOREFRONT_THEME,
      brand: { ...DEFAULT_STOREFRONT_THEME.brand, logoAssetId: logoId, headingFont: 'serif' as const, buttonStyle: 'pill' as const },
      pages: [{ id: 'page-about', slug: 'about', title: 'About us', body: 'Our story.', template: 'story' as const, enabled: true, blocks: [] }],
      sections: DEFAULT_STOREFRONT_THEME.sections.map((section) => section.type === 'hero'
        ? { ...section, imageAssetId: heroImageId, imageAlt: 'Storefront hero image' }
        : section)
    };
    render(<StorefrontClient catalog={{ ...catalog, theme }} />);

    expect(screen.getByRole('img', { name: 'Northstar Store logo' }).getAttribute('src')).toContain(logoId);
    expect(screen.getByRole('img', { name: 'Storefront hero image' }).getAttribute('src')).toContain(heroImageId);
    expect(screen.getByRole('link', { name: 'About us' }).getAttribute('href')).toBe('/s/northstar/main/about');
  });

  it('persists only available variant quantities in a store-scoped browser cart', async () => {
    window.localStorage.clear();
    const { unmount } = render(<StorefrontClient catalog={catalog} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add +' }));
    await waitFor(() => {
      expect(JSON.parse(window.localStorage.getItem('commerce-cart:northstar:main') || '{}')).toEqual({ 'variant-1': 1 });
    });
    unmount();

    render(<StorefrontClient catalog={catalog} />);
    await waitFor(() => expect(screen.getByText('Your cart · 1')).toBeTruthy());
    cleanup();

    const otherStore = { ...catalog, store: { ...catalog.store, slug: 'outlet' } };
    render(<StorefrontClient catalog={otherStore} />);
    await waitFor(() => expect(screen.getByText('Your cart · 0')).toBeTruthy());
  });

  it('ignores malformed browser cart data without breaking the storefront', async () => {
    window.localStorage.setItem('commerce-cart:northstar:main', '{not-json');
    render(<StorefrontClient catalog={catalog} />);
    await waitFor(() => expect(screen.getByText('Your cart · 0')).toBeTruthy());
    expect(screen.getByText('Your cart is empty.')).toBeTruthy();
  });

  it('does not allow an out-of-stock variant to be added', () => {
    const unavailableCatalog = {
      ...catalog,
      products: [{
        ...catalog.products[0],
        variants: [{ ...catalog.products[0].variants[0], id: 'variant-oos', in_stock: false }]
      }]
    };
    render(<StorefrontClient catalog={unavailableCatalog} />);
    expect(screen.getByRole('button', { name: 'Out of stock' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('Your cart · 0')).toBeTruthy();
  });

  it('requires an explicit clear before switching to a different store cart', async () => {
    const { unmount } = render(<StorefrontClient catalog={catalog} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add +' }));
    await waitFor(() => {
      expect(JSON.parse(window.localStorage.getItem('commerce-cart:northstar:main') || '{}')).toEqual({ 'variant-1': 1 });
    });
    unmount();

    const otherStore = { ...catalog, store: { ...catalog.store, name: 'Northstar Outlet', slug: 'outlet' } };
    render(<StorefrontClient catalog={otherStore} />);
    const switchDialog = await screen.findByRole('alertdialog', { name: /you already have a cart from another store/i });
    expect(switchDialog.textContent).toContain('Northstar Store');
    expect(screen.getByRole('button', { name: 'Clear previous cart and switch stores' })).toBeTruthy();
    expect(window.localStorage.getItem('commerce-cart:northstar:main')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Clear previous cart and switch stores' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(window.localStorage.getItem('commerce-cart:northstar:main')).toBeNull());
    expect(JSON.parse(window.localStorage.getItem('commerce-active-cart-v1') || '{}')).toMatchObject({
      workspace_slug: 'northstar', store_slug: 'outlet'
    });

    fireEvent.click(screen.getByRole('button', { name: 'Add +' }));
    await waitFor(() => {
      expect(JSON.parse(window.localStorage.getItem('commerce-cart:northstar:outlet') || '{}')).toEqual({ 'variant-1': 1 });
    });
  });

  it('requires acknowledgement when a saved cart restores with a changed catalogue price', async () => {
    window.localStorage.setItem('commerce-cart:northstar:main', JSON.stringify({ 'variant-1': 2 }));
    window.localStorage.setItem('commerce-cart-prices:northstar:main', JSON.stringify({ 'variant-1': 200000 }));
    render(<StorefrontClient catalog={catalog} />);

    expect(await screen.findByText(/some cart items changed price or availability/i)).toBeTruthy();
    const acknowledge = screen.getByRole('button', { name: 'I’ve reviewed the updated cart' });
    expect(acknowledge).toBeTruthy();
    fireEvent.click(acknowledge);
    await waitFor(() => expect(screen.queryByText(/some cart items changed price or availability/i)).toBeNull());
    expect(screen.getByText('Your cart · 2')).toBeTruthy();
  });

  it('clamps restored quantities to current available inventory and requires review', async () => {
    const limitedStockCatalog = {
      ...catalog,
      products: [{
        ...catalog.products[0],
        variants: [{ ...catalog.products[0].variants[0], available_quantity: 2 }]
      }]
    };
    window.localStorage.setItem('commerce-cart:northstar:main', JSON.stringify({ 'variant-1': 4 }));
    window.localStorage.setItem('commerce-cart-prices:northstar:main', JSON.stringify({ 'variant-1': 250000 }));

    render(<StorefrontClient catalog={limitedStockCatalog} />);

    expect(await screen.findByText(/some cart items changed price or availability/i)).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem('commerce-cart:northstar:main') || '{}')).toEqual({ 'variant-1': 2 });
    expect(screen.getByText('Your cart · 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'I’ve reviewed the updated cart' })).toBeTruthy();
  });

  it('removes unavailable saved-cart lines and requires the customer to review the update', async () => {
    window.localStorage.setItem('commerce-cart:northstar:main', JSON.stringify({ 'variant-1': 2 }));
    window.localStorage.setItem('commerce-cart-prices:northstar:main', JSON.stringify({ 'variant-1': 250000 }));
    const unavailableCatalog = {
      ...catalog,
      products: [{
        ...catalog.products[0],
        variants: [{ ...catalog.products[0].variants[0], in_stock: false }]
      }]
    };
    render(<StorefrontClient catalog={unavailableCatalog} />);

    expect(await screen.findByText(/some cart items changed price or availability/i)).toBeTruthy();
    expect(screen.getByText('Your cart · 0')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'I’ve reviewed the updated cart' })).toBeTruthy();
  });

});
