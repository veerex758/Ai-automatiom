'use client';

import type { MouseEvent } from 'react';
import StorefrontContentPageRenderer from './content-page-renderer';
import type { StorefrontPage } from '@/lib/storefront-theme';

type Props = {
  page: StorefrontPage;
  storeName: string;
  storeHref: string;
  onPreviewNavigate: (pageSlug: string) => void;
};

/** Editor-only link handling; the published content page remains a server component. */
export default function StorefrontContentPagePreview({
  page,
  storeName,
  storeHref,
  onPreviewNavigate
}: Props) {
  function handlePreviewClick(event: MouseEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest<HTMLAnchorElement>('a[href]');
    if (!anchor) return;

    if (anchor.classList.contains('primary-button')) {
      event.preventDefault();
      onPreviewNavigate('home');
      return;
    }

    // Links inside page content are intentionally inert in the merchant preview.
    if (anchor.closest('.storefront-content-blocks')) event.preventDefault();
  }

  return (
    <div className="storefront-content-page-preview" onClick={handlePreviewClick}>
      <StorefrontContentPageRenderer page={page} storeName={storeName} storeHref={storeHref} />
    </div>
  );
}
