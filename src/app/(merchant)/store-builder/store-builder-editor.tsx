'use client';

import { useState, type CSSProperties } from 'react';
import { saveStorefrontThemeAction } from '@/app/actions/merchant';
import { STOREFRONT_ACCENTS, type StorefrontTheme, type StorefrontThemePreset, type StorefrontAccent } from '@/lib/storefront-theme';

type ProductPreview = { title: string; price: string };

type Props = {
  storeId: string;
  storeName: string;
  storeSlug: string;
  workspaceSlug: string;
  storeStatus: string;
  initialTheme: StorefrontTheme;
  products: ProductPreview[];
  saved?: boolean;
};

const PRESETS: { id: StorefrontThemePreset; name: string; description: string }[] = [
  { id: 'atelier', name: 'Atelier', description: 'Editorial, spacious and image-led.' },
  { id: 'studio', name: 'Studio', description: 'Minimal, crisp and modern.' },
  { id: 'market', name: 'Market', description: 'Warm, expressive and energetic.' }
];

const ACCENTS: { id: StorefrontAccent; name: string }[] = [
  { id: 'forest', name: 'Forest' },
  { id: 'ocean', name: 'Ocean' },
  { id: 'clay', name: 'Terracotta' },
  { id: 'plum', name: 'Plum' },
  { id: 'ink', name: 'Ink' }
];

export default function StoreBuilderEditor({
  storeId,
  storeName,
  storeSlug,
  workspaceSlug,
  storeStatus,
  initialTheme,
  products,
  saved = false
}: Props) {
  const [theme, setTheme] = useState<StorefrontTheme>(initialTheme);
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const accent = STOREFRONT_ACCENTS[theme.accent];
  const previewStyle = { '--storefront-accent': accent } as CSSProperties;
  const storefrontUrl = '/s/' + workspaceSlug + '/' + storeSlug;

  return (
    <div className="store-builder-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">ONLINE STORE</p>
          <h1>Store Builder</h1>
          <p className="muted">Shape your storefront visually. Your live catalogue and checkout stay connected.</p>
        </div>
        {storeStatus === 'active'
          ? <a className="secondary-button" href={storefrontUrl} target="_blank" rel="noreferrer">Open published store ↗</a>
          : <span className="status-pill status-draft">Draft store</span>}
      </div>

      {saved ? <p className="notice-success">Your storefront design has been saved.</p> : null}

      <div className="store-builder-layout">
        <section className="surface-card store-builder-controls">
          <div className="section-heading">
            <div><h2>Design settings</h2><p className="muted">Editing {storeName}</p></div>
          </div>

          <form action={saveStorefrontThemeAction} className="store-builder-form">
            <input type="hidden" name="store_id" value={storeId} />
            <input type="hidden" name="theme_json" value={JSON.stringify(theme)} />

            <fieldset className="store-builder-fieldset">
              <legend>Choose a starting design</legend>
              <div className="store-builder-presets">
                {PRESETS.map((preset) => (
                  <label className={theme.preset === preset.id ? 'store-builder-preset is-selected' : 'store-builder-preset'} key={preset.id}>
                    <input
                      type="radio"
                      name="design-preview"
                      value={preset.id}
                      checked={theme.preset === preset.id}
                      onChange={() => setTheme((current) => ({ ...current, preset: preset.id }))}
                    />
                    <span className={'store-builder-preset-art preset-art-' + preset.id}><i /><b /><em /></span>
                    <strong>{preset.name}</strong>
                    <small>{preset.description}</small>
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="store-builder-fieldset">
              <legend>Brand colour</legend>
              <div className="store-builder-colours">
                {ACCENTS.map((item) => (
                  <label className={theme.accent === item.id ? 'store-builder-colour is-selected' : 'store-builder-colour'} key={item.id}>
                    <input
                      type="radio"
                      name="accent-preview"
                      value={item.id}
                      checked={theme.accent === item.id}
                      onChange={() => setTheme((current) => ({ ...current, accent: item.id }))}
                    />
                    <span style={{ backgroundColor: STOREFRONT_ACCENTS[item.id] }} />
                    {item.name}
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="store-builder-fieldset">
              <legend>Homepage content</legend>
              <label className="store-builder-label">
                Main headline
                <input
                  value={theme.heroTitle}
                  minLength={4}
                  maxLength={90}
                  onChange={(event) => setTheme((current) => ({ ...current, heroTitle: event.target.value }))}
                  required
                />
              </label>
              <label className="store-builder-label">
                Supporting text
                <textarea
                  value={theme.heroSubtitle}
                  minLength={10}
                  maxLength={220}
                  rows={3}
                  onChange={(event) => setTheme((current) => ({ ...current, heroSubtitle: event.target.value }))}
                  required
                />
              </label>
              <label className="store-builder-toggle">
                <input
                  type="checkbox"
                  checked={theme.showCategories}
                  onChange={(event) => setTheme((current) => ({ ...current, showCategories: event.target.checked }))}
                />
                <span><strong>Show category filters</strong><small>Let shoppers browse products by category.</small></span>
              </label>
            </fieldset>

            <div className="store-builder-save-row">
              <span className="fine-print">Changes update the preview immediately. Save to apply them to your storefront.</span>
              <button className="primary-button" type="submit">Save design</button>
            </div>
          </form>
        </section>

        <section className="store-builder-preview-column">
          <div className="store-builder-preview-toolbar">
            <div><strong>Live preview</strong><small>Using {storeName}'s catalogue</small></div>
            <div className="store-builder-viewport" role="group" aria-label="Preview size">
              <button type="button" className={viewport === 'desktop' ? 'is-active' : ''} aria-pressed={viewport === 'desktop'} onClick={() => setViewport('desktop')}>Desktop</button>
              <button type="button" className={viewport === 'mobile' ? 'is-active' : ''} aria-pressed={viewport === 'mobile'} onClick={() => setViewport('mobile')}>Mobile</button>
            </div>
          </div>

          <div className={viewport === 'mobile' ? 'store-builder-preview-frame is-mobile' : 'store-builder-preview-frame'}>
            <div className={'store-builder-preview storefront-theme-' + theme.preset} style={previewStyle}>
              <header className="store-builder-preview-nav"><span className="store-builder-preview-mark">{storeName.slice(0, 1).toUpperCase()}</span><strong>{storeName}</strong><span>Menu　 Cart</span></header>
              <section className="store-builder-preview-hero">
                <small>THE OFFICIAL STORE</small>
                <h2>{theme.heroTitle}</h2>
                <p>{theme.heroSubtitle}</p>
                <span className="store-builder-preview-cta">Explore collection ↓</span>
              </section>
              <section className="store-builder-preview-products">
                <div><small>THE COLLECTION</small><h3>Featured products</h3></div>
                {theme.showCategories ? <div className="store-builder-preview-chips"><span>All</span><span>New arrivals</span><span>Popular</span></div> : null}
                <div className="store-builder-preview-grid">
                  {(products.length ? products.slice(0, 3) : [
                    { title: 'Your product', price: 'Price appears here' },
                    { title: 'Another product', price: 'Connected to your catalogue' }
                  ]).map((product, index) => (
                    <article key={product.title + index}>
                      <div className="store-builder-product-image">{product.title.slice(0, 1).toUpperCase()}</div>
                      <strong>{product.title}</strong><small>{product.price}</small>
                    </article>
                  ))}
                </div>
              </section>
              <footer className="store-builder-preview-footer">{storeName} · Powered by Commerce</footer>
            </div>
          </div>
          <p className="store-builder-preview-note">This preview reflects your design settings and connected product names. The published storefront continues to use live stock, delivery quotes and secure checkout.</p>
        </section>
      </div>
    </div>
  );
}
