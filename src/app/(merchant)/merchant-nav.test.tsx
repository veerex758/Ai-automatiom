// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  usePathname: () => '/orders'
}));

import MerchantNav from './merchant-nav';

afterEach(() => cleanup());

function openGroup(label: string) {
  const button = screen.getByRole('button', { name: new RegExp(label, 'i') });
  if (button.getAttribute('aria-expanded') !== 'true') fireEvent.click(button);
}

describe('merchant navigation', () => {
  it('marks the current route as active and opens its group', () => {
    render(<MerchantNav role="owner" />);

    expect(screen.getByRole('link', { name: 'Orders' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBeNull();
    expect(screen.getByRole('button', { name: /Sales/i }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeTruthy();
  });

  it('organises the merchant destinations into focused groups', () => {
    render(<MerchantNav role="owner" />);

    openGroup('Catalogue');
    for (const label of ['Products', 'Categories & collections', 'Inventory & warehouses']) {
      expect(screen.getByRole('link', { name: label })).toBeTruthy();
    }

    openGroup('Storefront');
    for (const label of ['Stores & channels', 'Store Builder', 'Custom domains']) {
      expect(screen.getByRole('link', { name: label })).toBeTruthy();
    }

    openGroup('Operations');
    for (const label of ['Shipping & tracking', 'Suppliers', 'Purchasing', 'Dropshipping']) {
      expect(screen.getByRole('link', { name: label })).toBeTruthy();
    }

    openGroup('Customers & insights');
    for (const label of ['Customers', 'CRM & relationships', 'Business intelligence', 'Analytics', 'Business reports']) {
      expect(screen.getByRole('link', { name: label })).toBeTruthy();
    }
  });

  it('exposes platform operations only when the server explicitly allowlists the operator', () => {
    const { unmount } = render(<MerchantNav role="owner" showOperations />);
    openGroup('Workspace & tools');
    expect(screen.getByRole('link', { name: 'Platform operations' })).toBeTruthy();
    unmount();

    render(<MerchantNav role="owner" />);
    openGroup('Workspace & tools');
    expect(screen.queryByRole('link', { name: 'Platform operations' })).toBeNull();
  });

  it('exposes analytics to permitted reporting roles and hides it from staff', () => {
    const manager = render(<MerchantNav role="manager" />);
    openGroup('Customers & insights');
    expect(screen.getByRole('link', { name: 'Analytics' })).toBeTruthy();
    manager.unmount();

    render(<MerchantNav role="staff" />);
    expect(screen.queryByRole('button', { name: /Customers & insights/i })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Analytics' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Business reports' })).toBeNull();
  });

  it('does not expose order screens to reporting-only analysts', () => {
    render(<MerchantNav role="analyst" />);
    openGroup('Customers & insights');
    expect(screen.getByRole('link', { name: 'Business reports' })).toBeTruthy();
    openGroup('Sales');
    expect(screen.queryByRole('link', { name: 'Orders' })).toBeNull();
  });

  it('hides workspace administration from managers and staff', () => {
    const manager = render(<MerchantNav role="manager" />);
    openGroup('Workspace & tools');
    expect(screen.queryByRole('link', { name: 'Team & permissions' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Developer tools' })).toBeNull();
    manager.unmount();

    render(<MerchantNav role="staff" />);
    expect(screen.queryByRole('button', { name: /Workspace & tools/i })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Team & permissions' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Developer tools' })).toBeNull();
  });

  it('keeps the cashier experience focused on the point of sale', () => {
    render(<MerchantNav role="cashier" />);

    expect(screen.getByRole('link', { name: 'Point of sale' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Overview' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Catalogue/i })).toBeNull();
  });

  it('provides a collapsible mobile navigation control', () => {
    render(<MerchantNav role="owner" />);

    const toggle = screen.getByRole('button', { name: 'Open navigation' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Close navigation' }).getAttribute('aria-expanded')).toBe('true');
  });
});
