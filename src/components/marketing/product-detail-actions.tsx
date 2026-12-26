'use client';
import { useState } from 'react';
import Link from 'next/link';
import ShareActions from './share-actions';

type Variant = { id: string; title: string; price_minor: number; currency: string; in_stock: boolean };
type Props = {
  workspaceSlug: string; storeSlug: string; storeName: string;
  productTitle: string; productDescription: string | null;
  variants: Variant[]; publicUrl: string;
};

export default function ProductDetailActions(props: Props) {
  const [variantId, setVariantId] = useState(props.variants.find((item) => item.in_stock)?.id ?? '');
  const [message, setMessage] = useState('');
  const selected = props.variants.find((item) => item.id === variantId);
  const storePath = \`/s/\${encodeURIComponent(props.workspaceSlug)}/\${encodeURIComponent(props.storeSlug)}\`;

  function addToCart() {
    if (!selected?.in_stock) return;
    try {
      const key = \`commerce-cart:\${props.workspaceSlug}:\${props.storeSlug}\`;
      const raw = window.localStorage.getItem(key);
      const current = raw ? JSON.parse(raw) as Record<string, number> : {};
      const quantity = Number(current[selected.id] ?? 0);
      current[selected.id] = Math.min(100, (Number.isInteger(quantity) && quantity > 0 ? quantity : 0) + 1);
      window.localStorage.setItem(key, JSON.stringify(current));
      const ref = new URLSearchParams(window.location.search).get('commerce_ref');
      setMessage('Added to your cart. Opening the merchant store…');
      window.location.assign(storePath + (ref ? '?commerce_ref=' + encodeURIComponent(ref) : '') + '#checkout');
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
      <Link className="secondary-button full-width" href={storePath}>Visit {props.storeName}</Link>
      <ShareActions url={props.publicUrl} title={props.productTitle} description={props.productDescription ?? undefined} />
    </div>
  );
}
