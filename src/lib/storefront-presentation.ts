import type { CSSProperties } from 'react';
import { STOREFRONT_ACCENTS, type StorefrontTheme } from '@/lib/storefront-theme';

export type StorefrontDesignTokens = {
  surface: string;
  text: string;
  muted: string;
  border: string;
  heroBackground: string;
  cardRadius: string;
  cardShadow: string;
};

export type StorefrontPresentation = {
  className: string;
  style: CSSProperties;
  tokens: StorefrontDesignTokens;
};

const PRESET_TOKENS: Record<StorefrontTheme['preset'], StorefrontDesignTokens> = {
  atelier: {
    surface: '#ffffff',
    text: '#26352b',
    muted: '#718078',
    border: '#e7ece7',
    heroBackground: '#f4f5f0',
    cardRadius: '12px',
    cardShadow: '0 8px 26px rgba(27, 45, 32, 0.055)',
  },
  studio: {
    surface: '#ffffff',
    text: '#25313a',
    muted: '#71808a',
    border: '#e1e7eb',
    heroBackground: '#edf1f4',
    cardRadius: '5px',
    cardShadow: 'none',
  },
  market: {
    surface: '#fffdfa',
    text: '#3b3029',
    muted: '#83756b',
    border: '#f0dfd3',
    heroBackground: '#f7e9df',
    cardRadius: '14px',
    cardShadow: '0 8px 26px rgba(91, 54, 30, 0.07)',
  },
  luxe: {
    surface: '#fffdf8',
    text: '#30291f',
    muted: '#837968',
    border: '#e8dfcf',
    heroBackground: '#eee5d4',
    cardRadius: '2px',
    cardShadow: '0 14px 34px rgba(48, 41, 31, 0.09)',
  },
  bold: {
    surface: '#ffffff',
    text: '#171717',
    muted: '#626262',
    border: '#dedede',
    heroBackground: '#f0f0f0',
    cardRadius: '0px',
    cardShadow: '0 10px 24px rgba(0, 0, 0, 0.08)',
  },
  nature: {
    surface: '#fbfdf9',
    text: '#263b2c',
    muted: '#718174',
    border: '#dce8dc',
    heroBackground: '#e9f1e8',
    cardRadius: '18px',
    cardShadow: '0 8px 24px rgba(38, 59, 44, 0.07)',
  }
};

const BACKGROUND_OVERRIDES: Record<StorefrontTheme['brand']['background'], string> = {
  white: '#ffffff',
  paper: '#f7f8f4',
  warm: '#fff8f0',
  cool: '#f2f5f7'
};

const WIDTH_TOKENS: Record<StorefrontTheme['brand']['contentWidth'], string> = {
  narrow: '760px',
  standard: '1040px',
  wide: '1320px'
};

function cssVariables(tokens: StorefrontDesignTokens, theme: StorefrontTheme): CSSProperties {
  return {
    '--storefront-accent': STOREFRONT_ACCENTS[theme.accent],
    '--storefront-page-background': BACKGROUND_OVERRIDES[theme.brand.background],
    '--storefront-surface': tokens.surface,
    '--storefront-text': tokens.text,
    '--storefront-muted': tokens.muted,
    '--storefront-border': tokens.border,
    '--storefront-hero-background': tokens.heroBackground,
    '--storefront-card-radius': tokens.cardRadius,
    '--storefront-card-shadow': tokens.cardShadow,
    '--storefront-content-max': WIDTH_TOKENS[theme.brand.contentWidth],
    '--storefront-heading-font': theme.brand.headingFont === 'serif'
      ? 'Georgia, serif'
      : theme.brand.headingFont === 'rounded' ? 'Trebuchet MS, sans-serif' : 'Manrope, sans-serif',
    '--storefront-body-font': theme.brand.bodyFont === 'serif'
      ? 'Georgia, serif'
      : theme.brand.bodyFont === 'rounded' ? 'Trebuchet MS, sans-serif' : 'Inter, sans-serif'
  } as CSSProperties;
}

/** One source of truth for visual tokens used by preview and published pages. */
export function getStorefrontPresentation(
  theme: StorefrontTheme,
  extraClassName = ''
): StorefrontPresentation {
  const tokens = PRESET_TOKENS[theme.preset];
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

  return { className, style: cssVariables(tokens, theme), tokens };
}
