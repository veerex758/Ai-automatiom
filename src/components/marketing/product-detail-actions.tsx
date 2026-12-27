'use client';
import { useState } from 'react';
import Link from 'next/link';
import ShareActions from './share-actions';

type Variant = { id: string; title: string; price_minor: number; currency: string; in_stock: boolean };
type Props = {
  workspaceSlug: string; storeSlug: string; storeName: string;
  productSlug: string; productTitle: string; productDescription: string | null;
  variants: Variant[]; publicUrl: string;
};

export default function ProductDetailActions(props: Props) {
  const [variantId, setVariantId] = useState(props.variants.find((item) => item.in_stock)?.id ?? '');
  const [message, setMessage] = useState('');
  const selected = props.variants.find((item) => item.id === variantId);
  const storePath = `/s/${encodeURIComponent(props.workspaceSlug)}/${encodeURIComponent(props.storeSlug)}`;

  function addToCart() {
    if (!selected?.in_stock) return;
    try {
      const key = `commerce-cart:${props.workspaceSlug}:${props.storeSlug}`;
      const raw = window.localStorage.getItem(key);
      const current = raw ? JSON.parse(raw) as Record<string, number> : {};
      const quantity = Number(current[selected.id] ?? 0);
      current[selected.id] = Math.min(100, (Number.isInteger(quantity) && quantity > 0 ? quantity : 0) + 1);
      window.localStorage.setItem(key, JSON.stringify(current));
      if (window.localStorage.getItem('commerce-analytics-consent') === 'granted') {
        const visitorKey = 'commerce-marketing-session';
        const visitorId = window.sessionStorage.getItem(visitorKey) || crypto.randomUUID();
        window.sessionStorage.setItem(visitorKey, visitorId);
        const shareToken = window.sessionStorage.getItem(`commerce-ref:${props.workspaceSlug}:${props.storeSlug}`);
        void fetch('/api/growth/events', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', keepalive: true,
          body: JSON.stringify({
            workspace_slug: props.workspaceSlug, store_slug: props.storeSlug,
            event_type: 'add_to_cart', visitor_id: visitorId, product_slug: selected ? props.productSlug : undefined,
            ...(shareToken && /^[a-f0-9]{48}$/.test(shareToken) ? { share_token: shareToken } : {})
          })
        }).catch(() => undefined);
      }
      const params=new URLSearchParams(window.location.search);
      const ref=params.get('commerce_ref');
      const referralCode=params.get('referral_code');
      if(ref) params.set('commerce_ref',ref);
      if(referralCode&&/^[A-Z0-9]{6,16}$/i.test(referralCode)) params.set('referral_code',referralCode.toUpperCase());
      const query=params.toString();
      setMessage('Added to your cart. Opening the merchant store…');
      window.location.assign(storePath+(query?'?'+query:'')+'#checkout');
    } catch {
      setMessage('Your browser could not save this cart. Open the store and add the item there.');
    }
  }

  return (
    <div className="product-detail-actions">
      {props.variants.length ? (
        <label className="product-detail-variant">Choose an option
          <select value={variantId} onChange={(event) => setVariantId(event.target.value)}>
            {props.variants.map((variant) => (
              <option key={variant.id} value={variant.id} disabled={!variant.in_stock}>
                {variant.title} · {variant.in_stock ? 'In stock' : 'Out of stock'}
              </option>
            ))}
          </select>
        </label>
      ) : <p className="notice-info">This item is currently unavailable.</p>}
      <button type="button" className="primary-button full-width" disabled={!selected?.in_stock} onClick={addToCart}>Add to cart</button>
      {message ? <p role="status">{message}</p> : null}
      <Link className="secondary-button full-width" href={storePath+(typeof window!=='undefined'&&new URLSearchParams(window.location.search).get('referral_code')?'?referral_code='+encodeURIComponent(new URLSearchParams(window.location.search).get('referral_code')??''):'')}>Visit {props.storeName}</Link>
      <ShareActions url={props.publicUrl} title={props.productTitle} description={props.productDescription ?? undefined} />
    </div>
  );
}
