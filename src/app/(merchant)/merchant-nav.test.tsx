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
    render(<MerchantNav role="owner" />);

    expect(screen.getByRole('link', { name: 'Orders' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeTruthy();
  });

  it('keeps all workspace destinations available', () => {
    render(<MerchantNav role="owner" />);

    for (const label of ['Analytics', 'AI operations', 'Payment recovery', 'Shipping & tracking', 'Products', 'Inventory & warehouses', 'Customers', 'Point of sale', 'Social commerce', 'Stores & channels', 'Team & permissions', 'Custom domains']) {
      expect(screen.getByRole('link', { name: label })).toBeTruthy();
    }
  });

  it('exposes platform operations only when the server explicitly allowlists the operator', () => {
    const { unmount } = render(<MerchantNav role="owner" showOperations />);
    expect(screen.getByRole('link', { name: 'Platform operations' })).toBeTruthy();
    unmount();
    const second = render(<MerchantNav role="owner" />);
    expect(screen.queryByRole('link', { name: 'Platform operations' })).toBeNull();
    second.unmount();
  });

  it('exposes merchant analytics to order managers but not staff or cashiers', () => {
    const manager = render(<MerchantNav role="manager" />);
    expect(screen.getByRole('link', { name: 'Analytics' })).toBeTruthy();
    manager.unmount();

    const staff = render(<MerchantNav role="staff" />);
    expect(screen.queryByRole('link', { name: 'Analytics' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'AI operations' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Payment recovery' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Shipping & tracking' })).toBeNull();
    staff.unmount();

    render(<MerchantNav role="cashier" />);
    expect(screen.queryByRole('link', { name: 'Analytics' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'AI operations' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Payment recovery' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Shipping & tracking' })).toBeNull();
  });

  it('does not expose order screens to reporting-only analysts', () => {
    render(<MerchantNav role="analyst" />);
    expect(screen.getByRole('link', { name: 'Business reports' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Orders' })).toBeNull();
  });

  it('hides team management from managers and staff', () => {
    for (const role of ['manager', 'staff'] as const) {
      const { unmount } = render(<MerchantNav role={role} />);
      expect(screen.queryByRole('link', { name: 'Team & permissions' })).toBeNull();
      expect(screen.queryByRole('link', { name: 'Developer tools' })).toBeNull();
      expect(screen.queryByRole('link', { name: 'Custom domains' })).toBeNull();
      unmount();
    }
  });
});
