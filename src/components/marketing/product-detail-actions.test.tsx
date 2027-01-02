// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ProductDetailActions from './product-detail-actions';

vi.mock('./share-actions', () => ({ default: () => null }));

const baseProps = {
  workspaceSlug: 'northstar',
  storeSlug: 'outlet',
  storeName: 'Northstar Outlet',
  productSlug: 'everyday-trainers',
  productTitle: 'Everyday Trainers',
  productDescription: 'Lightweight everyday footwear.',
  variants: [{
    id: 'variant-outlet',
    title: 'Default',
    price_minor: 250000,
    currency: 'NGN',
    in_stock: true,
    available_quantity: 4
  }],
  publicUrl: 'https://commerce.example/p/northstar/outlet/everyday-trainers'
};

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => cleanup());

describe('product detail cart boundary', () => {
  it('does not add a product to another merchant cart before explicit switch confirmation', () => {
    window.localStorage.setItem('commerce-active-cart-v1', JSON.stringify({
      workspace_slug: 'northstar',
      store_slug: 'main',
      store_name: 'Northstar Main'
    }));
    window.localStorage.setItem('commerce-cart:northstar:main', JSON.stringify({ 'variant-main': 2 }));
    window.localStorage.setItem('commerce-cart-prices:northstar:main', JSON.stringify({ 'variant-main': 200000 }));

    render(<ProductDetailActions {...baseProps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));

    expect(screen.getByText(/active cart from another store/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: /return to existing cart/i }).getAttribute('href'))
      .toBe('/s/northstar/main#checkout');
    expect(window.localStorage.getItem('commerce-cart:northstar:main')).toBeTruthy();
    expect(window.localStorage.getItem('commerce-cart:northstar:outlet')).toBeNull();
  });

  it('disables direct add-to-cart when the selected variant is unavailable', () => {
    render(<ProductDetailActions {...baseProps} variants={[{ ...baseProps.variants[0], in_stock: false, available_quantity: 0 }]} />);
    expect((screen.getByRole('button', { name: 'Add to cart' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('option', { name: /out of stock/i })).toBeTruthy();
  });
});
