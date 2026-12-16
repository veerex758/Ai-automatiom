'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import Image from 'next/image';
import { formatMinorAmount } from '@/lib/money';
import { NIGERIAN_STATES } from '@/lib/nigeria-states';

type StorefrontVariant = {
  id: string;
  title: string;
  price_minor: number;
  currency: string;
  in_stock: boolean;
};

type StorefrontProduct = {
  id: string;
  title: string;
  description: string | null;
  variants: StorefrontVariant[];
  image_url?: string | null;
};

type StorefrontDeliveryRate = {
  state: string;
  delivery_fee_minor: number;
  estimated_days_min: number;
  estimated_days_max: number;
};

type StorefrontCatalog = {
  workspace: { slug: string; name: string; currency: string };
  store: { id: string; name: string; slug: string };
  products: StorefrontProduct[];
  delivery_rates: StorefrontDeliveryRate[];
};

type Props = {
  catalog: StorefrontCatalog;
};

export default function StorefrontClient({ catalog }: Props) {
  const [cart, setCart] = useState<Record<string, number>>({});
  const [cartLoaded, setCartLoaded] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [addressLine1, setAddressLine1] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [deliveryCity, setDeliveryCity] = useState('');
  const [deliveryRegion, setDeliveryRegion] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [provider, setProvider] = useState<'paystack' | 'flutterwave'>('paystack');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const variants = useMemo(() => {
    return catalog.products.flatMap((product) =>
      product.variants.map((variant) => ({ product, variant }))
    );
  }, [catalog.products]);

  const cartStorageKey = `commerce-cart:${catalog.workspace.slug}:${catalog.store.slug}`;

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(cartStorageKey);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const available = new Set(variants.filter(({ variant }) => variant.in_stock).map(({ variant }) => variant.id));
          const restored: Record<string, number> = {};
          for (const [variantId, quantity] of Object.entries(parsed)) {
            if (available.has(variantId) && Number.isInteger(quantity) && Number(quantity) > 0) {
              restored[variantId] = Math.min(Number(quantity), 100);
            }
          }
          setCart(restored);
        }
      }
    } catch {
      // Storage may be unavailable or contain invalid JSON; the cart remains usable in memory.
    } finally {
      setCartLoaded(true);
    }
  }, [cartStorageKey, variants]);

  useEffect(() => {
    if (!cartLoaded) return;
    try {
      if (Object.keys(cart).length) window.localStorage.setItem(cartStorageKey, JSON.stringify(cart));
      else window.localStorage.removeItem(cartStorageKey);
    } catch {
      // A blocked or full browser storage quota must not block shopping or checkout.
    }
  }, [cart, cartLoaded, cartStorageKey]);

  const visibleProducts = useMemo(() => {
    const query = searchTerm.trim().toLocaleLowerCase();
    if (!query) return catalog.products;
    return catalog.products.filter((product) =>
      [product.title, product.description ?? '', ...product.variants.map((variant) => variant.title)]
        .some((value) => value.toLocaleLowerCase().includes(query))
    );
  }, [catalog.products, searchTerm]);

  const cartLines = variants
    .filter(({ variant }) => (cart[variant.id] ?? 0) > 0)
    .map(({ product, variant }) => ({
      product,
      variant,
      quantity: cart[variant.id]
    }));

  const totalMinor = cartLines.reduce(
    (total, line) => total + Number(line.variant.price_minor) * line.quantity,
    0
  );
  const selectedDeliveryRate = catalog.delivery_rates.find((rate) => rate.state === deliveryRegion);
  const deliveryFeeMinor = selectedDeliveryRate ? Number(selectedDeliveryRate.delivery_fee_minor) : 0;
  const orderTotalMinor = totalMinor + deliveryFeeMinor;

  function changeQuantity(variantId: string, amount: number) {
    setCart((current) => {
      const next = { ...current };
      const quantity = (next[variantId] ?? 0) + amount;
      if (quantity <= 0) delete next[variantId];
      else {
        const selected = variants.find(({ variant }) => variant.id === variantId)?.variant;
        if (amount > 0 && !selected?.in_stock) return current;
        next[variantId] = Math.min(quantity, 100);
      }
      return next;
    });
    setError('');
  }

  async function submitCheckout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cartLines.length || submitting) return;
    if (!selectedDeliveryRate) {
      setError('Choose a delivery state that this store serves before continuing.');
      return;
    }

    const key = idempotencyKey || crypto.randomUUID();
    setIdempotencyKey(key);
    setSubmitting(true);
    setError('');

    try {
      const response = await fetch('/api/storefront/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          workspace_slug: catalog.workspace.slug,
          store_slug: catalog.store.slug,
          customer: {
            name: customerName,
            email: customerEmail,
            phone: customerPhone
          },
          delivery_address: {
            address_line1: addressLine1,
            address_line2: addressLine2,
            city: deliveryCity,
            region: deliveryRegion,
            postal_code: postalCode,
            country_code: 'NG'
          },
          items: cartLines.map((line) => ({
            variant_id: line.variant.id,
            quantity: line.quantity
          })),
          provider,
          idempotency_key: key
        })
      });

      const result = await response.json().catch(() => ({})) as {
        checkout_url?: string;
        status_url?: string;
        error?: string;
      };

      if ((response.ok || response.status === 202 || response.status === 409) && result.checkout_url) {
        window.location.assign(result.checkout_url);
        return;
      }

      if (result.status_url && (response.status === 202 || response.status === 409 || response.status === 502)) {
        window.location.assign(result.status_url);
        return;
      }

      setError(result.error ?? 'Checkout could not be started. Please try again.');
      if (response.status !== 202 && response.status !== 409) {
        setIdempotencyKey('');
      }
    } catch {
      setError('We could not reach the payment service. Your order may still be processing; submit again with the same cart to check its status.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="storefront-shell">
      <header className="storefront-nav">
        <a className="brand" href={'/s/' + catalog.workspace.slug + '/' + catalog.store.slug}>
          <span className="brandMark">C</span>
          <span>{catalog.store.name}<span className="brandDot">.</span></span>
        </a>
        <span className="storefront-workspace">{catalog.workspace.name}</span>
        <a className="storefront-cart-link" href="#your-cart">Your cart · {cartLines.reduce((n, line) => n + line.quantity, 0)}</a>
      </header>

      <section className="storefront-hero">
        <p className="eyebrow">THE OFFICIAL STORE</p>
        <h1>Thoughtful finds.<br /><em>Easy ordering.</em></h1>
        <p>Shop {catalog.store.name}. Choose what you need, add your details and pay securely at checkout.</p>
        <a className="primary-button" href="#catalogue">Explore the catalogue <span>↓</span></a>
      </section>

      <section className="storefront-body" id="catalogue">
        <div className="storefront-catalogue">
          <div className="storefront-section-heading">
            <div>
              <p className="eyebrow">THE COLLECTION</p>
              <h2>Available products</h2>
            </div>
            <span>{visibleProducts.length} of {catalog.products.length} products</span>
          </div>

          {catalog.products.length ? (
            <>
              <label className="storefront-search">Search products
                <input type="search" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} maxLength={80} placeholder="Search products and variants" aria-label="Search products" />
              </label>
              {visibleProducts.length ? <div className="storefront-product-grid">
              {visibleProducts.map((product) => (
                <article className="storefront-product-card" key={product.id}>
                  {product.image_url ? <div className="storefront-product-art"><Image src={product.image_url} alt={product.title + " product image"} width={640} height={360} unoptimized className="storefront-product-image" /></div> : <div className="storefront-product-art"><span>{product.title.slice(0, 1).toUpperCase()}</span></div>}
                  <div className="storefront-product-copy">
                    <h3>{product.title}</h3>
                    <p>{product.description || 'Quality selected by the store.'}</p>
                    <div className="storefront-variants">
                      {product.variants.map((variant) => (
                        <div className="storefront-variant" key={variant.id}>
                          <div>
                            <strong>{variant.title}</strong>
                            <b>{formatMinorAmount(variant.price_minor, variant.currency)}</b>
                          </div>
                          <button
                            type="button"
                            className="secondary-button"
                            disabled={!variant.in_stock}
                            onClick={() => changeQuantity(variant.id, 1)}
                          >
                            {variant.in_stock ? 'Add +' : 'Out of stock'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </article>
              ))}
            </div> : <div className="storefront-empty" role="status"><span>⌕</span><h3>No matching products</h3><p>Try a different product or variant name.</p></div>}
            </>
          ) : (
            <div className="storefront-empty">
              <span>◇</span>
              <h3>Products are being prepared</h3>
              <p>This store has not published any in-stock products yet. Please check back soon.</p>
            </div>
          )}
        </div>

        <aside className="storefront-checkout" id="your-cart">
          <div className="storefront-section-heading">
            <div><p className="eyebrow">READY WHEN YOU ARE</p><h2>Your cart</h2></div>
            <span>{cartLines.length} lines</span>
          </div>

          {cartLines.length ? (
            <div className="storefront-cart-lines">
              {cartLines.map((line) => (
                <div className="storefront-cart-line" key={line.variant.id}>
                  <div>
                    <strong>{line.product.title}</strong>
                    <small>{line.variant.title} · {formatMinorAmount(line.variant.price_minor, line.variant.currency)}</small>
                  </div>
                  <div className="quantity-control">
                    <button type="button" aria-label={'Remove one ' + line.product.title} onClick={() => changeQuantity(line.variant.id, -1)}>−</button>
                    <span>{line.quantity}</span>
                    <button type="button" aria-label={'Add one ' + line.product.title} onClick={() => changeQuantity(line.variant.id, 1)}>＋</button>
                  </div>
                </div>
              ))}
              <div className="storefront-total"><span>Subtotal</span><strong data-testid="storefront-subtotal">{formatMinorAmount(totalMinor, catalog.workspace.currency)}</strong></div>
              <div className="storefront-total"><span>Delivery {selectedDeliveryRate ? 'to ' + (NIGERIAN_STATES.find(([code]) => code === selectedDeliveryRate.state)?.[1] ?? selectedDeliveryRate.state) : 'fee'}</span><strong>{selectedDeliveryRate ? formatMinorAmount(deliveryFeeMinor, catalog.workspace.currency) : 'Select a state'}</strong></div>
              {selectedDeliveryRate ? <p className="storefront-field-hint">Estimated delivery: {selectedDeliveryRate.estimated_days_min}–{selectedDeliveryRate.estimated_days_max} days</p> : null}
              <div className="storefront-total storefront-grand-total"><span>Total</span><strong>{formatMinorAmount(orderTotalMinor, catalog.workspace.currency)}</strong></div>
            </div>
          ) : (
            <div className="storefront-cart-empty"><span>＋</span><p>Your cart is empty.</p><small>Add a product to begin checkout.</small></div>
          )}

          <form className="storefront-form" onSubmit={submitCheckout}>
            <h3>Delivery contact</h3>
            <label>Your name<input value={customerName} onChange={(event) => setCustomerName(event.target.value)} required minLength={2} maxLength={120} autoComplete="name" placeholder="Full name" /></label>
            <label>Email address<input value={customerEmail} onChange={(event) => setCustomerEmail(event.target.value)} required type="email" maxLength={254} autoComplete="email" placeholder="you@example.com" /></label>
            <label>Phone number<input value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} required minLength={7} maxLength={40} type="tel" autoComplete="tel" placeholder="0801 234 5678 or +234 801 234 5678" /></label>
            <p className="storefront-field-hint">Use a Nigerian number your delivery rider can reach.</p>
            <h3>Delivery address</h3>
            <label>Street address<input value={addressLine1} onChange={(event) => setAddressLine1(event.target.value)} required minLength={5} maxLength={180} autoComplete="address-line1" placeholder="House number and street" /></label>
            <label>Apartment, suite or landmark (optional)<input value={addressLine2} onChange={(event) => setAddressLine2(event.target.value)} maxLength={120} autoComplete="address-line2" placeholder="Nearby landmark or unit" /></label>
            <div className="form-row">
              <label>City / LGA<input value={deliveryCity} onChange={(event) => setDeliveryCity(event.target.value)} required minLength={2} maxLength={80} autoComplete="address-level2" placeholder="City or local government area" /></label>
              <label>Delivery state
                <select value={deliveryRegion} onChange={(event) => { setDeliveryRegion(event.target.value); setIdempotencyKey(''); }} required autoComplete="address-level1" disabled={!catalog.delivery_rates.length}>
                  <option value="">Select a covered state</option>
                  {catalog.delivery_rates.map((rate) => <option value={rate.state} key={rate.state}>{NIGERIAN_STATES.find(([code]) => code === rate.state)?.[1] ?? rate.state}</option>)}
                </select>
              </label>
            </div>
            <label>Postal code (optional)<input value={postalCode} onChange={(event) => setPostalCode(event.target.value)} maxLength={16} autoComplete="postal-code" placeholder="Postal code" /></label>
            <label>Country<select value="NG" disabled><option value="NG">Nigeria</option></select></label>
            {catalog.delivery_rates.length === 0 ? <p className="notice-info" role="status">This store has not configured delivery to any Nigerian state yet. Please contact the seller before placing an order.</p> : null}
            {selectedDeliveryRate ? <p className="storefront-field-hint">Delivery to {NIGERIAN_STATES.find(([code]) => code === selectedDeliveryRate.state)?.[1] ?? selectedDeliveryRate.state} costs {formatMinorAmount(deliveryFeeMinor, catalog.workspace.currency)} and is estimated at {selectedDeliveryRate.estimated_days_min}–{selectedDeliveryRate.estimated_days_max} days.</p> : null}
            <label>Payment method
              <select value={provider} onChange={(event) => setProvider(event.target.value as 'paystack' | 'flutterwave')}>
                <option value="paystack">Paystack</option>
                <option value="flutterwave">Flutterwave</option>
              </select>
            </label>
            {error ? <p className="notice-error" role="alert">{error}</p> : null}
            <button className="primary-button full-width" type="submit" disabled={!cartLines.length || !selectedDeliveryRate || submitting}>
              {submitting ? 'Preparing secure checkout…' : selectedDeliveryRate ? 'Pay ' + formatMinorAmount(orderTotalMinor, catalog.workspace.currency) : 'Choose delivery state'}
            </button>
            <p className="storefront-privacy">Your payment is handled by the selected payment provider. This store never receives your card details.</p>
          </form>
        </aside>
      </section>

      <footer className="storefront-footer">
        <span>{catalog.store.name}</span>
        <span>Storefront powered by Commerce</span>
      </footer>
    </main>
  );
}
