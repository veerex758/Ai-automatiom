// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import StorefrontRenderer from './storefront-renderer';
import { DEFAULT_STOREFRONT_THEME } from '@/lib/storefront-theme';

const workspace = { slug: 'northstar', name: 'Northstar Retail' };
const store = { slug: 'main', name: 'Northstar Store' };
afterEach(() => cleanup());

const enabledPage = {
  ...DEFAULT_STOREFRONT_THEME.pages[0],
  enabled: true,
  title: 'Our story',
  slug: 'our-story'
};

describe('canonical StorefrontRenderer', () => {
  it.each([
    ['preview', true],
    ['published', false]
  ] as const)('uses the same storefront composition in %s mode', (mode, previewOnly) => {
    const { container } = render(
      <StorefrontRenderer
        workspace={workspace}
        store={store}
        theme={DEFAULT_STOREFRONT_THEME}
        cartItemCount={2}
        previewOnly={previewOnly}
        renderSection={(section) => <section key={section.id} data-testid="canonical-section">{section.title}</section>}
        checkoutContent={<div data-testid="checkout-slot">Cart content</div>}
      />
    );

    const main = container.querySelector('[data-storefront-renderer="true"]');
    expect(main?.getAttribute('data-renderer-mode')).toBe(mode);
    expect(main?.querySelector('.storefront-nav')).not.toBeNull();
    expect(main?.querySelector('.storefront-body')).not.toBeNull();
    expect(main?.querySelector('.storefront-page-sections')).not.toBeNull();
    expect(main?.querySelector('.storefront-checkout')).not.toBeNull();
    expect(screen.getAllByTestId('canonical-section').length).toBeGreaterThan(0);
    expect(screen.getByTestId('checkout-slot')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Your cart/ }).getAttribute('href'))
      .toBe(previewOnly ? '#preview-cart' : '#your-cart');
  });

  it('routes the page-navigation link into the selected preview page state', () => {
    const onPreviewNavigate = vi.fn();
    render(
      <StorefrontRenderer
        workspace={workspace}
        store={store}
        theme={{ ...DEFAULT_STOREFRONT_THEME, pages: [enabledPage] }}
        cartItemCount={0}
        previewOnly
        onPreviewNavigate={onPreviewNavigate}
        renderSection={(section) => <section key={section.id}>{section.title}</section>}
      />
    );

    fireEvent.click(screen.getByRole('link', { name: 'Our story' }));
    expect(onPreviewNavigate).toHaveBeenCalledWith('our-story');
  });

  it('routes preview navigation into the selected page state without leaving the editor', () => {
    const onPreviewNavigate = vi.fn();
    render(
      <StorefrontRenderer
        workspace={workspace}
        store={store}
        theme={{ ...DEFAULT_STOREFRONT_THEME, pages: [enabledPage] }}
        cartItemCount={0}
        previewOnly
        onPreviewNavigate={onPreviewNavigate}
        contentPage={enabledPage}
      />
    );

    fireEvent.click(screen.getByRole('link', { name: 'Home' }));
    expect(onPreviewNavigate).toHaveBeenCalledWith('home');
    expect(screen.getByRole('heading', { name: 'Our story' })).toBeTruthy();
  });

  it('renders the same custom-page body component used by published content pages', () => {
    render(
      <StorefrontRenderer
        workspace={workspace}
        store={store}
        theme={{ ...DEFAULT_STOREFRONT_THEME, pages: [enabledPage] }}
        cartItemCount={0}
        contentPage={enabledPage}
      />
    );

    expect(screen.getByRole('heading', { name: 'Our story' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Return to Northstar Store' }).getAttribute('href'))
      .toBe('/s/northstar/main');
    expect(screen.queryByRole('link', { name: /Your cart/ })).toBeNull();
  });
});
