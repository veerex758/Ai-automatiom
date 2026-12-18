// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import StorefrontContentPageRenderer from './content-page-renderer';
import { DEFAULT_STOREFRONT_THEME } from '@/lib/storefront-theme';
import { getStorefrontPresentation } from '@/lib/storefront-presentation';

afterEach(() => cleanup());

const page = {
  ...DEFAULT_STOREFRONT_THEME.pages[2],
  enabled: true,
  blocks: [
    { id: 'policy-text', type: 'text' as const, content: 'Delivery takes two to four business days.' },
    { id: 'policy-link', type: 'button' as const, content: 'Read delivery policy', href: '/shipping' },
    { id: 'policy-badge', type: 'badge' as const, content: 'Customer first' }
  ]
};

describe('shared storefront content page renderer', () => {
  it('renders the same page template structure used by published pages', () => {
    render(<StorefrontContentPageRenderer page={page} storeName="Northstar" storeHref="/s/northstar/main" />);

    expect(screen.getByRole('heading', { level: 1, name: page.title })).toBeTruthy();
    expect(screen.getByText('Delivery takes two to four business days.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Read delivery policy ↗' }).getAttribute('href')).toBe('/shipping');
    expect(screen.getByRole('link', { name: 'Return to Northstar' }).getAttribute('href')).toBe('/s/northstar/main');
  });

  it('keeps links inside the editor when rendering a preview', () => {
    render(<StorefrontContentPageRenderer page={page} storeName="Northstar" storeHref="/s/northstar/main" previewOnly />);
    expect(fireEvent.click(screen.getByRole('link', { name: 'Read delivery policy ↗' }))).toBe(false);
    expect(screen.getByRole('link', { name: 'Read delivery policy ↗' }).getAttribute('href')).toBe('/shipping');
  });

  it('uses one shared presentation contract for editor, homepage and custom page shells', () => {
    const publicHome = getStorefrontPresentation(DEFAULT_STOREFRONT_THEME);
    const editorHome = getStorefrontPresentation(DEFAULT_STOREFRONT_THEME, 'store-builder-preview-shell');
    const publicContentPage = getStorefrontPresentation(DEFAULT_STOREFRONT_THEME, 'storefront-content-page');

    expect(editorHome.className.replace(' store-builder-preview-shell', '')).toBe(publicHome.className);
    expect(publicContentPage.className.replace(' storefront-content-page', '')).toBe(publicHome.className);
    expect(editorHome.style).toEqual(publicHome.style);
    expect(publicContentPage.style).toEqual(publicHome.style);
  });
});
