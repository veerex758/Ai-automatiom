// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  usePathname: () => '/orders'
}));

import MerchantNav from './merchant-nav';

afterEach(() => cleanup());

describe('merchant navigation', () => {
  it('marks the current workspace route as active and exposes it accessibly', () => {
    render(<MerchantNav />);

    expect(screen.getByRole('link', { name: 'Orders' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeTruthy();
  });

  it('keeps all workspace destinations available', () => {
    render(<MerchantNav />);

    for (const label of ['Products', 'Inventory', 'Customers', 'Point of sale', 'WhatsApp orders', 'Stores & channels']) {
      expect(screen.getByRole('link', { name: label })).toBeTruthy();
    }
  });
});
