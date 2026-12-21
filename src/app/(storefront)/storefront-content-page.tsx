'use client';

import type { StorefrontPage, StorefrontTheme } from '@/lib/storefront-theme';
import StorefrontRenderer from '@/components/storefront/storefront-renderer';
import StorefrontVitals from '@/app/(storefront)/storefront-vitals';

type Props = {
  workspace: { slug: string; name: string };
  store: { name: string; slug: string };
  page: StorefrontPage;
  theme: StorefrontTheme;
};

export default function StorefrontContentPage({ workspace, store, page, theme }: Props) {
  return (
    <>
    <StorefrontVitals />
    <StorefrontRenderer
      workspace={workspace}
      store={store}
      theme={theme}
      cartItemCount={0}
      contentPage={page}
      footer={<footer className="storefront-custom-footer"><strong>{store.name}</strong><p>Thank you for visiting.</p></footer>}
    />
    </>
  );
}
