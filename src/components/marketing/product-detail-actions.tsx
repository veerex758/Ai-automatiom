'use client';
import { useState } from 'react';
import Link from 'next/link';
import ShareActions from './share-actions';

type Variant = { id: string; title: string; price_minor: number; currency: string; in_stock: boolean; available_quantity?: number };
type Props = {
  workspaceSlug: string; storeSlug: string; storeName: string;
  productSlug: string; productTitle: string; productDescription: string | null;
  variants: Variant[]; publicUrl: string; referralCode?: string;
};

export default function ProductDetailActions(props: Props) {
  const [variantId, setVariantId] = useState(props.variants.find((item) => item.in_stock)?.id ?? '');
  const [message, setMessage] = useState('');
  const [activeCartStore, setActiveCartStore] = useState<{ workspace_slug: string; store_slug: string; store_name?: string } | null>(null);
  const selected = props.variants.find((item) => item.id === variantId);
  const storePath = `/s/${encodeURIComponent(props.workspaceSlug)}/${encodeURIComponent(props.storeSlug)}`;
  const activeCartStorageKey = 'commerce-active-cart-v1';

  async function withActiveCartLock<T>(operation: () => T | Promise<T>): Promise<T> {
    type CartLockManager = {
      request<R>(name: string, options: { mode: 'exclusive' }, callback: () => R | Promise<R>): Promise<R>;
    };
    const lockManager = typeof navigator !== 'undefined'
      ? (navigator as Navigator & { locks?: CartLockManager }).locks
      : undefined;
    return lockManager?.request
      ? lockManager.request(activeCartStorageKey, { mode: 'exclusive' }, operation)
      : operation();
  }

  async function addToCart(confirmStoreSwitch = false) {
    if (!selected?.in_stock) return;
    await withActiveCartLock(async () => {
    try {
      const key = `commerce-cart:${props.workspaceSlug}:${props.storeSlug}`;
      const pointer = JSON.parse(window.localStorage.getItem(activeCartStorageKey) ?? 'null') as {
        workspace_slug?: string; store_slug?: string; store_name?: string
      } | null;
      const switchingStores = Boolean(pointer?.workspace_slug && pointer?.store_slug
        && (pointer.workspace_slug !== props.workspaceSlug || pointer.store_slug !== props.storeSlug));
      if (switchingStores && !confirmStoreSwitch && pointer?.workspace_slug && pointer?.store_slug) {
        setActiveCartStore({ workspace_slug: pointer.workspace_slug, store_slug: pointer.store_slug,
          ...(pointer.store_name ? { store_name: pointer.store_name } : {}) });
        setMessage('You already have an active cart from another store. Return to it or clear it before adding this product.');
        return;
      }
      if (switchingStores && confirmStoreSwitch) {
        if (pointer?.workspace_slug && pointer?.store_slug) {
          try {
            const oldSessionId = window.sessionStorage.getItem(`commerce-growth-cart-id:${pointer.workspace_slug}:${pointer.store_slug}`);
            const oldRecoveryToken = window.sessionStorage.getItem(`commerce-growth-cart-token:${pointer.workspace_slug}:${pointer.store_slug}`);
            if (oldSessionId && oldRecoveryToken) {
              await fetch('/api/growth/cart-sessions/cancel', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                cache: 'no-store',
                body: JSON.stringify({ cart_session_id: oldSessionId, recovery_token: oldRecoveryToken })
              });
            }
          } catch {
            // The local cart is still cleared; a failed network cancellation cannot mix merchants.
          }
        }
        for (let index = window.localStorage.length - 1; index >= 0; index--) {
          const savedKey = window.localStorage.key(index);
          if (savedKey?.startsWith('commerce-cart:') || savedKey?.startsWith('commerce-cart-prices:')) window.localStorage.removeItem(savedKey);
        }
        for (let index = window.sessionStorage.length - 1; index >= 0; index--) {
          const savedKey = window.sessionStorage.key(index);
          if (savedKey?.startsWith('commerce-growth-cart-')) window.sessionStorage.removeItem(savedKey);
        }
      }
      const raw = window.localStorage.getItem(key);
      const current = raw ? JSON.parse(raw) as Record<string, number> : {};
      const quantity = Number(current[selected.id] ?? 0);
      const currentQuantity = Number.isInteger(quantity) && quantity > 0 ? quantity : 0;
      const maximum = Number.isSafeInteger(selected.available_quantity)
        ? Math.min(100, Math.max(0, Number(selected.available_quantity))) : 100;
      if (currentQuantity + 1 > maximum) {
        setMessage(`Only ${maximum} unit${maximum === 1 ? '' : 's'} of this option are currently available.`);
        return;
      }
      current[selected.id] = Math.min(maximum, currentQuantity + 1);
      window.localStorage.setItem(key, JSON.stringify(current));
      const priceKey = `commerce-cart-prices:${props.workspaceSlug}:${props.storeSlug}`;
      let prices: Record<string, unknown> = {};
      try {
        const savedPrices: unknown = JSON.parse(window.localStorage.getItem(priceKey) ?? 'null');
        if (savedPrices && typeof savedPrices === 'object' && !Array.isArray(savedPrices)) {
          prices = savedPrices as Record<string, unknown>;
        }
      } catch { prices = {}; }
      prices[selected.id] = Number(selected.price_minor);
      window.localStorage.setItem(priceKey, JSON.stringify(prices));
      window.localStorage.setItem(activeCartStorageKey, JSON.stringify({
        workspace_slug: props.workspaceSlug, store_slug: props.storeSlug, store_name: props.storeName
      }));
      setActiveCartStore(null);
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
    });
  }

  return (
    <div className="product-detail-actions">
      {props.variants.length ? (
        <label className="product-detail-variant">Choose an option
          <select value={variantId} onChange={(event) => setVariantId(event.target.value)}>
            {props.variants.map((variant) => (
              <option key={variant.id} value={variant.id} disabled={!variant.in_stock}>
                {variant.title} · {variant.in_stock ? `In stock${Number.isInteger(variant.available_quantity) ? ` · ${variant.available_quantity} available` : ''}` : 'Out of stock'}
              </option>
            ))}
          </select>
        </label>
      ) : <p className="notice-info">This item is currently unavailable.</p>}
      <button type="button" className="primary-button full-width" disabled={!selected?.in_stock} onClick={() => { void addToCart(); }}>Add to cart</button>
      {message ? <p role="status">{message}</p> : null}
      {activeCartStore ? (
        <div className="notice-info" role="group" aria-label="Switch active shopping cart">
          <p>Your existing cart belongs to {activeCartStore.store_name || `${activeCartStore.workspace_slug}/${activeCartStore.store_slug}`}.</p>
          <Link className="secondary-button full-width" href={`/s/${encodeURIComponent(activeCartStore.workspace_slug)}/${encodeURIComponent(activeCartStore.store_slug)}#checkout`}>Return to existing cart</Link>
          <button type="button" className="primary-button full-width" onClick={() => addToCart(true)}>Clear previous cart and add this product</button>
        </div>
      ) : null}
      <Link className="secondary-button full-width" href={storePath+(props.referralCode?'?referral_code='+encodeURIComponent(props.referralCode):'')}>Visit {props.storeName}</Link>
      <ShareActions url={props.publicUrl} title={props.productTitle} description={props.productDescription ?? undefined} />
    </div>
  );
}
