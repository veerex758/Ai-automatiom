// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import StorefrontProductGrid from './product-grid';

afterEach(() => cleanup());

const products = [{
  id: 'product-1',
  title: 'Everyday Trainers',
  description: 'Lightweight everyday footwear.',
  category: 'Footwear',
  tags: ['New Arrival'],
  variants: [{
    id: 'variant-1',
    title: 'Size 42',
    price: '₦25,000.00',
    optionValues: { Size: '42', Colour: 'Black' },
    inStock: true
  }]
}];

describe('shared storefront product grid', () => {
  it('shows the same catalogue content and a disabled preview action in the editor', () => {
    render(<StorefrontProductGrid products={products} previewOnly />);
    expect(screen.getByRole('heading', { name: 'Everyday Trainers' })).toBeTruthy();
    expect(screen.getByText('Footwear')).toBeTruthy();
    expect(screen.getByText('Size: 42')).toBeTruthy();
    expect(screen.getByText('Colour: Black')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Preview only' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('adds available variants to the live cart and prevents adding unavailable stock', () => {
    const onAdd = vi.fn();
    render(<StorefrontProductGrid products={products} onAddToCart={onAdd} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add +' }));
    expect(onAdd).toHaveBeenCalledWith('variant-1');
    cleanup();

    render(<StorefrontProductGrid products={[{
      ...products[0],
      variants: [{ ...products[0].variants[0], id: 'variant-2', inStock: false }]
    }]} onAddToCart={onAdd} />);
    expect((screen.getByRole('button', { name: 'Out of stock' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
