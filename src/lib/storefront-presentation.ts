import type { CSSProperties } from 'react';
import { STOREFRONT_ACCENTS, type StorefrontTheme } from '@/lib/storefront-theme';

export type StorefrontPresentation = {
  className: string;
  style: CSSProperties;
};

/** One source of truth for the visual shell used by the editor and public storefront. */
export function getStorefrontPresentation(
  theme: StorefrontTheme,
  extraClassName = ''
): StorefrontPresentation {
  const className = [
    'storefront-shell',
    extraClassName,
    'storefront-theme-' + theme.preset,
    'storefront-font-heading-' + theme.brand.headingFont,
    'storefront-font-body-' + theme.brand.bodyFont,
    'storefront-buttons-' + theme.brand.buttonStyle,
    'storefront-width-' + theme.brand.contentWidth,
    'storefront-background-' + theme.brand.background
  ].filter(Boolean).join(' ');

  const style = {
    '--storefront-accent': STOREFRONT_ACCENTS[theme.accent],
    '--storefront-heading-font': theme.brand.headingFont === 'serif'
      ? 'Georgia, serif'
      : theme.brand.headingFont === 'rounded' ? 'Trebuchet MS, sans-serif' : 'Manrope, sans-serif',
    '--storefront-body-font': theme.brand.bodyFont === 'serif'
      ? 'Georgia, serif'
      : theme.brand.bodyFont === 'rounded' ? 'Trebuchet MS, sans-serif' : 'Inter, sans-serif'
  } as CSSProperties;

  return { className, style };
}
