// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import StorefrontClient from './storefront-client';
import { formatMinorAmount } from '@/lib/money';

beforeEach(() => window.localStorage.clear());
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

  it('uses the selected live courier quote for the delivery fee and order total', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        quote_id: 'quote-live-001',
        expires_at: '2026-12-17T08:00:00.000Z',
        courier_options: [{
          courier_id: 'courier-17',
          courier_name: 'Lagos Express',
          service_code: 'same-city',
          service_type: 'pickup',
          currency: 'NGN',
          customer_price_minor: 125000,
          provider_cost_minor: 100000,
          delivery_eta: '1-2 days',
          pickup_eta: null
        }]
      })
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<StorefrontClient catalog={catalog} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add +' }));
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Test Buyer' } });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'buyer@example.test' } });
    fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: '+2348012345678' } });
    fireEvent.change(screen.getByLabelText('Street address'), { target: { value: '12 Test Street' } });
    fireEvent.change(screen.getByLabelText('City / LGA'), { target: { value: 'Lagos' } });
    fireEvent.change(screen.getByLabelText('Delivery state'), { target: { value: 'LAGOS' } });
    fireEvent.click(screen.getByRole('button', { name: 'Get live delivery rates' }));

    await waitFor(() => {
      expect(screen.getByText(/Selected courier: Lagos Express/)).toBeTruthy();
    });
    expect(screen.getAllByText(formatMinorAmount(125000, 'NGN')).length).toBeGreaterThan(0);
    expect(screen.getByText(formatMinorAmount(375000, 'NGN'))).toBeTruthy();
    expect(screen.getByRole('button', { name: /Pay/ }).hasAttribute('disabled')).toBe(false);
    expect(fetchMock).toHaveBeenCalledWith('/api/storefront/shipping/quotes', expect.objectContaining({
      method: 'POST',
      cache: 'no-store'
    }));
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
});
