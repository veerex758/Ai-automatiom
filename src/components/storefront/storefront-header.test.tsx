// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import StorefrontHeader from './storefront-header';

afterEach(() => cleanup());

const props = {
  storeName: 'Northstar Store',
  workspaceName: 'Northstar Retail',
  workspaceSlug: 'northstar',
  storeSlug: 'main',
  logoAssetId: null,
  pages: [{ id: 'page-1', slug: 'about', title: 'About us' }],
  cartItemCount: 3,
  imageUrlForAsset: (id: string) => '/assets/' + id
};

describe('shared storefront header', () => {
  it('uses public store and page links on the live storefront', () => {
    render(<StorefrontHeader {...props} />);
    expect(screen.getByRole('link', { name: /Northstar Store/ }).getAttribute('href')).toBe('/s/northstar/main');
    expect(screen.getByRole('link', { name: 'About us' }).getAttribute('href')).toBe('/s/northstar/main/about');
    expect(screen.getByRole('link', { name: 'Your cart · 3' }).getAttribute('href')).toBe('#your-cart');
  });

  it('can render the content-page navigation without a cart link', () => {
    render(<StorefrontHeader {...props} includeHomeLink showCartLink={false} />);
    expect(screen.getByRole('link', { name: 'Home' }).getAttribute('href')).toBe('/s/northstar/main');
    expect(screen.getByRole('link', { name: 'About us' }).getAttribute('href')).toBe('/s/northstar/main/about');
    expect(screen.queryByRole('link', { name: /Your cart/ })).toBeNull();
  });

  it('uses in-preview anchors and preview copy in Store Builder', () => {
    render(<StorefrontHeader {...props} workspaceName="Store preview" previewOnly />);
    expect(screen.getByRole('link', { name: /Northstar Store/ }).getAttribute('href')).toBe('#catalogue');
    expect(screen.getByRole('link', { name: 'About us' }).getAttribute('href')).toBe('#page-about');
    expect(screen.getByText('Store preview')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Your cart · 3' }).getAttribute('href')).toBe('#preview-cart');
  });
});
