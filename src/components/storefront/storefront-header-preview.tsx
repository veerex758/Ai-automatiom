'use client';

import type { MouseEvent } from 'react';
import StorefrontHeader, { type StorefrontHeaderProps } from './storefront-header';

type Props = StorefrontHeaderProps & {
  onPreviewNavigate: (pageSlug: string) => void;
};

/** Client-only click handling for the merchant's interactive preview. */
export default function StorefrontHeaderPreview({ onPreviewNavigate, ...headerProps }: Props) {
  function handlePreviewClick(event: MouseEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest<HTMLAnchorElement>('a[href]');
    const href = anchor?.getAttribute('href');
    if (!href) return;
    if (href === '#catalogue') {
      event.preventDefault();
      onPreviewNavigate('home');
    } else if (href.startsWith('#page-')) {
      event.preventDefault();
      onPreviewNavigate(href.slice('#page-'.length));
    }
  }

  return (
    <div className="storefront-header-preview" onClick={handlePreviewClick}>
      <StorefrontHeader {...headerProps} previewOnly />
    </div>
  );
}
