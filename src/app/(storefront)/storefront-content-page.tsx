'use client';

import type { CSSProperties } from 'react';
import Image from 'next/image';
import type { StorefrontPage, StorefrontTheme } from '@/lib/storefront-theme';
import { STOREFRONT_ACCENTS } from '@/lib/storefront-theme';

type Props = {
  workspace: { slug: string; name: string };
  store: { name: string; slug: string };
  page: StorefrontPage;
  theme: StorefrontTheme;
};

export default function StorefrontContentPage({ workspace, store, page, theme }: Props) {
  const assetUrl = (assetId: string) => '/api/storefront/brand-media/' + encodeURIComponent(workspace.slug) + '/' + encodeURIComponent(store.slug) + '/' + encodeURIComponent(assetId);
  const style = {
    '--storefront-accent': STOREFRONT_ACCENTS[theme.accent],
    '--storefront-heading-font': theme.brand.headingFont === 'serif' ? 'Georgia, serif' : theme.brand.headingFont === 'rounded' ? 'Trebuchet MS, sans-serif' : 'Manrope, sans-serif',
    '--storefront-body-font': theme.brand.bodyFont === 'serif' ? 'Georgia, serif' : theme.brand.bodyFont === 'rounded' ? 'Trebuchet MS, sans-serif' : 'Inter, sans-serif'
  } as CSSProperties;
  const className = 'storefront-shell storefront-content-page storefront-theme-' + theme.preset
    + ' storefront-font-heading-' + theme.brand.headingFont + ' storefront-font-body-' + theme.brand.bodyFont
    + ' storefront-buttons-' + theme.brand.buttonStyle + ' storefront-width-' + theme.brand.contentWidth
    + ' storefront-background-' + theme.brand.background;

  return (
    <main className={className} style={style}>
      <header className="storefront-nav">
        <a className="brand" href={'/s/' + workspace.slug + '/' + store.slug}>
          {theme.brand.logoAssetId ? <Image className="storefront-brand-logo" src={assetUrl(theme.brand.logoAssetId)} alt={store.name + ' logo'} width={34} height={34} unoptimized /> : <span className="brandMark">{store.name.slice(0, 1).toUpperCase()}</span>}
          <span>{store.name}<span className="brandDot">.</span></span>
        </a>
        <nav className="storefront-page-nav" aria-label="Store pages">
          <a href={'/s/' + workspace.slug + '/' + store.slug}>Home</a>
          {theme.pages.filter((item) => item.enabled).map((item) => <a href={'/s/' + workspace.slug + '/' + store.slug + '/' + item.slug} key={item.id}>{item.title}</a>)}
        </nav>
        <span className="storefront-workspace">{workspace.name}</span>
      </header>
      <article className={'storefront-content-article storefront-page-template-' + page.template}>
        <p className="eyebrow">{page.template === 'policy' ? 'CUSTOMER INFORMATION' : page.template === 'contact' ? 'GET IN TOUCH' : page.template === 'faq' ? 'HELP & INFORMATION' : 'OUR STORY'}</p>
        <h1>{page.title}</h1>
        <p className="storefront-content-body">{page.body}</p>
        {page.template === 'contact' ? <p className="storefront-content-hint">Add your verified business email, phone number or support channel to this page before publishing.</p> : null}
        <div className="storefront-content-blocks">
          {page.blocks.map((block) => block.type === 'button'
            ? <a className="storefront-block-link" href={block.href ?? '#'} key={block.id}>{block.content} ↗</a>
            : block.type === 'badge'
              ? <span className="storefront-block-badge" key={block.id}>{block.content}</span>
              : page.template === 'faq'
                ? <details key={block.id}><summary>{block.content.split('?')[0].slice(0, 110)}?</summary><p>{block.content.includes('?') ? block.content.slice(block.content.indexOf('?') + 1).trim() : block.content}</p></details>
                : <p key={block.id}>{block.content}</p>)}
        </div>
        <a className="primary-button" href={'/s/' + workspace.slug + '/' + store.slug}>Return to store</a>
      </article>
      <footer className="storefront-custom-footer"><strong>{store.name}</strong><p>Thank you for visiting.</p></footer>
    </main>
  );
}
