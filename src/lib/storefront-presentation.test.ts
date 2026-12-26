import { describe, expect, it } from 'vitest';
import { DEFAULT_STOREFRONT_THEME } from '@/lib/storefront-theme';
import { getStorefrontPresentation } from './storefront-presentation';

describe('shared storefront design tokens', () => {
  it('returns deterministic design tokens and CSS variables for each preset', () => {
    const atelier = getStorefrontPresentation({ ...DEFAULT_STOREFRONT_THEME, preset: 'atelier' });
    const studio = getStorefrontPresentation({ ...DEFAULT_STOREFRONT_THEME, preset: 'studio' });
    const market = getStorefrontPresentation({ ...DEFAULT_STOREFRONT_THEME, preset: 'market' });

    expect(atelier.tokens.cardRadius).toBe('12px');
    expect(studio.tokens.cardRadius).toBe('5px');
    expect(market.tokens.cardRadius).toBe('14px');
    expect(atelier.className).toContain('storefront-theme-atelier');
    expect(studio.className).toContain('storefront-theme-studio');
    expect(market.className).toContain('storefront-theme-market');
    expect((atelier.style as Record<string, string>)['--storefront-accent']).toBe('#1d6548');
    expect((atelier.style as Record<string, string>)['--storefront-page-background']).toBe('#ffffff');
    expect((studio.style as Record<string, string>)['--storefront-page-background']).toBe('#ffffff');
    expect((market.style as Record<string, string>)['--storefront-content-max']).toBe('1040px');
    expect('pageBackground' in atelier.tokens).toBe(false);
    expect('contentMaxWidth' in atelier.tokens).toBe(false);
  });

  it('maps brand width, background, typography and button settings into shared CSS variables', () => {
    const presentation = getStorefrontPresentation({
      ...DEFAULT_STOREFRONT_THEME,
      brand: {
        ...DEFAULT_STOREFRONT_THEME.brand,
        contentWidth: 'narrow',
        background: 'warm',
        headingFont: 'serif',
        bodyFont: 'rounded',
        buttonStyle: 'pill'
      }
    });
    const style = presentation.style as Record<string, string>;

    expect(style['--storefront-content-max']).toBe('760px');
    expect(style['--storefront-page-background']).toBe('#fff8f0');
    expect(style['--storefront-content-max']).toBe('760px');
    expect(style['--storefront-heading-font']).toBe('Georgia, serif');
    expect(style['--storefront-body-font']).toBe('Trebuchet MS, sans-serif');
    expect(presentation.className).toContain('storefront-buttons-pill');
    expect(presentation.className).toContain('storefront-width-narrow');
  });
});
