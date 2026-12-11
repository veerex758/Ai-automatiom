// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import StorefrontClient from './storefront-client';
import { formatMinorAmount } from '@/lib/money';

afterEach(() => cleanup());

const catalog = {
  workspace: { slug: 'northstar', name: 'Northstar Retail', currency: 'NGN' },
  store: { id: 'store-1', name: 'Northstar Store', slug: 'main' },
  products: [
    {
      id: 'product-1',
      title: 'Everyday Trainers',
      description: 'Lightweight everyday footwear.',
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
    expect(screen.getByText(formatMinorAmount(500000, 'NGN'))).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove one Everyday Trainers' }));
    expect(screen.getByText('Your cart · 1')).toBeTruthy();
    expect(screen.getAllByText(formatMinorAmount(250000, 'NGN')).length).toBeGreaterThan(1);
  });

  it('removes a cart line when quantity reaches zero', () => {
    render(<StorefrontClient catalog={catalog} />);

    fireEvent.click(screen.getByRole('button', { name: 'Add +' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove one Everyday Trainers' }));

    expect(screen.getByText('Your cart · 0')).toBeTruthy();
    expect(screen.getByText('Your cart is empty.')).toBeTruthy();
  });
});
