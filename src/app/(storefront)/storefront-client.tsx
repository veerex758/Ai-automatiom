'use client';

import { useEffect, useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import Image from 'next/image';
import { formatMinorAmount } from '@/lib/money';
import { NIGERIAN_STATES } from '@/lib/nigeria-states';
import { DEFAULT_STOREFRONT_THEME, STOREFRONT_ACCENTS, type StorefrontTheme, type StorefrontSection } from '@/lib/storefront-theme';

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
  category: string | null;
  tags: string[];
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
  theme?: StorefrontTheme;
};

type ShippingCourierOption = {
  courier_id: string;
  courier_name: string;
  service_code: string;
  service_type: 'pickup' | 'dropoff';
  currency: 'NGN';
  customer_price_minor: number;
  provider_cost_minor: number;
  delivery_eta: string | null;
  pickup_eta: string | null;
};

type Props = {
  catalog: StorefrontCatalog;
};

export default function StorefrontClient({ catalog }: Props) {
  const theme = catalog.theme ?? DEFAULT_STOREFRONT_THEME;
  const storefrontStyle = {
    '--storefront-accent': STOREFRONT_ACCENTS[theme.accent],
    '--storefront-heading-font': theme.brand.headingFont === 'serif' ? 'Georgia, serif' : theme.brand.headingFont === 'rounded' ? 'Trebuchet MS, sans-serif' : 'Manrope, sans-serif',
    '--storefront-body-font': theme.brand.bodyFont === 'serif' ? 'Georgia, serif' : theme.brand.bodyFont === 'rounded' ? 'Trebuchet MS, sans-serif' : 'Inter, sans-serif'
  } as CSSProperties;
  const storefrontAssetUrl = (assetId: string) => '/api/storefront/brand-media/' + encodeURIComponent(catalog.workspace.slug) + '/' + encodeURIComponent(catalog.store.slug) + '/' + encodeURIComponent(assetId);
  const storefrontClass = 'storefront-shell storefront-theme-' + theme.preset + ' storefront-font-heading-' + theme.brand.headingFont + ' storefront-font-body-' + theme.brand.bodyFont + ' storefront-buttons-' + theme.brand.buttonStyle + ' storefront-width-' + theme.brand.contentWidth + ' storefront-background-' + theme.brand.background;
  const [cart, setCart] = useState<Record<string, number>>({});
  const [cartLoaded, setCartLoaded] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeCategory, setActiveCategory] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [addressLine1, setAddressLine1] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [deliveryCity, setDeliveryCity] = useState('');
  const [deliveryRegion, setDeliveryRegion] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [shippingQuoteId, setShippingQuoteId] = useState('');
  const [shippingOptions, setShippingOptions] = useState<ShippingCourierOption[]>([]);
  const [selectedCourierKey, setSelectedCourierKey] = useState('');
  const [quotingDelivery, setQuotingDelivery] = useState(false);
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

  const categories = useMemo(() => Array.from(new Set(
    catalog.products.map((product) => product.category?.trim()).filter((value): value is string => Boolean(value))
  )).sort((a, b) => a.localeCompare(b)), [catalog.products]);

  const visibleProducts = useMemo(() => {
    const query = searchTerm.trim().toLocaleLowerCase();
    return catalog.products.filter((product) => {
      if (activeCategory && product.category !== activeCategory) return false;
      if (!query) return true;
      return [
        product.title,
        product.description ?? '',
        product.category ?? '',
        ...product.tags,
        ...product.variants.map((variant) => variant.title)
      ].some((value) => value.toLocaleLowerCase().includes(query));
    });
  }, [catalog.products, searchTerm, activeCategory]);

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
  const selectedShippingOption = shippingOptions.find((option) =>
    selectedCourierKey === option.courier_id + ':' + option.service_code
  );
  const deliveryFeeMinor = selectedShippingOption?.customer_price_minor ?? 0;
  const orderTotalMinor = totalMinor + deliveryFeeMinor;

  function invalidateShippingQuote() {
    setShippingQuoteId('');
    setShippingOptions([]);
    setSelectedCourierKey('');
    setIdempotencyKey('');
  }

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
    invalidateShippingQuote();
    setError('');
  }

  async function fetchDeliveryQuotes() {
    if (quotingDelivery || submitting || !cartLines.length) return;
    if (!customerName.trim() || !customerEmail.trim() || !customerPhone.trim()
      || !addressLine1.trim() || !deliveryCity.trim() || !deliveryRegion) {
      setError('Enter your contact details and delivery address before requesting courier rates.');
      return;
    }

    setQuotingDelivery(true);
    setError('');
    invalidateShippingQuote();
    try {
      const response = await fetch('/api/storefront/shipping/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          workspace_slug: catalog.workspace.slug,
          store_slug: catalog.store.slug,
          customer: { name: customerName, email: customerEmail, phone: customerPhone },
          delivery_address: {
            address_line1: addressLine1,
            address_line2: addressLine2,
            city: deliveryCity,
            region: deliveryRegion,
            postal_code: postalCode,
            country_code: 'NG'
          },
          items: cartLines.map((line) => ({ variant_id: line.variant.id, quantity: line.quantity }))
        })
      });

      const result = await response.json().catch(() => ({})) as {
        quote_id?: string;
        expires_at?: string;
        courier_options?: ShippingCourierOption[];
        error?: string;
      };
      if (!response.ok || !result.quote_id || !Array.isArray(result.courier_options) || !result.courier_options.length) {
        setError(result.error ?? 'Live delivery rates could not be loaded.');
        return;
      }

      setShippingQuoteId(result.quote_id);
      setShippingOptions(result.courier_options);
      const first = result.courier_options[0];
      setSelectedCourierKey(first.courier_id + ':' + first.service_code);
    } catch {
      setError('We could not reach the courier service. Check the address and try again.');
    } finally {
      setQuotingDelivery(false);
    }
  }

  async function submitCheckout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cartLines.length || submitting) return;
    if (!shippingQuoteId || !selectedShippingOption) {
      setError('Request live delivery rates and select a courier before continuing.');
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
          shipping_quote_id: shippingQuoteId,
          selected_courier_id: selectedShippingOption.courier_id,
          selected_service_code: selectedShippingOption.service_code,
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

  function renderPublicSection(section: StorefrontSection) {
    const blocks = section.blocks.filter((block) => block.content.trim());
    if (section.type === 'hero') {
      return <section className="storefront-hero" key={section.id}>
        {section.imageAssetId ? <Image className="storefront-section-image storefront-hero-image" src={storefrontAssetUrl(section.imageAssetId)} alt={section.imageAlt || section.title} width={1400} height={650} unoptimized /> : null}
        <p className="eyebrow">THE OFFICIAL STORE</p>
        <h1>{section.title}</h1>
        <p>{section.body}</p>
        <a className="primary-button" href="#catalogue">{section.buttonLabel || 'Explore the catalogue'} <span>↓</span></a>
        {blocks.map((block) => block.type === 'button'
          ? <a className="storefront-block-link" href={block.href ?? '#catalogue'} key={block.id}>{block.content} ↗</a>
          : block.type === 'badge'
            ? <span className="storefront-block-badge" key={block.id}>{block.content}</span>
            : <p className="storefront-section-block" key={block.id}>{block.content}</p>)}
      </section>;
    }

    if (section.type === 'featured_products') {
      return <section className="storefront-catalogue storefront-page-section" key={section.id}>
        {section.imageAssetId ? <Image className="storefront-section-image" src={storefrontAssetUrl(section.imageAssetId)} alt={section.imageAlt || section.title} width={1200} height={500} unoptimized /> : null}
        <div className="storefront-section-heading">
          <div><p className="eyebrow">THE COLLECTION</p><h2>{section.title}</h2><p className="storefront-section-description">{section.body}</p></div>
          <span>{visibleProducts.length} of {catalog.products.length} products</span>
        </div>
        {catalog.products.length ? <>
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
                  {(product.category || product.tags.length) ? <div className="storefront-taxonomy">
                    {product.category ? <span className="storefront-category-label">{product.category}</span> : null}
                    {product.tags.map((tag) => <span key={tag}>{tag}</span>)}
                  </div> : null}
                  <div className="storefront-variants">
                    {product.variants.map((variant) => (
                      <div className="storefront-variant" key={variant.id}>
                        <div><strong>{variant.title}</strong><b>{formatMinorAmount(variant.price_minor, variant.currency)}</b></div>
                        <button type="button" className="secondary-button" disabled={!variant.in_stock} onClick={() => changeQuantity(variant.id, 1)}>
                          {variant.in_stock ? 'Add +' : 'Out of stock'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </article>
            ))}
          </div> : <div className="storefront-empty" role="status"><span>⌕</span><h3>No matching products</h3><p>Try a different product or variant name.</p></div>}
        </> : <div className="storefront-empty"><span>◇</span><h3>Products are being prepared</h3><p>This store has not published any in-stock products yet. Please check back soon.</p></div>}
        {blocks.map((block) => block.type === 'button'
          ? <a className="storefront-block-link" href={block.href ?? '#catalogue'} key={block.id}>{block.content} ↗</a>
          : block.type === 'badge'
            ? <span className="storefront-block-badge" key={block.id}>{block.content}</span>
            : <p className="storefront-section-block" key={block.id}>{block.content}</p>)}
      </section>;
    }

    if (section.type === 'category_list') {
      if (!theme.showCategories || !categories.length) return null;
      return <section className="storefront-category-section storefront-page-section" key={section.id}>
        {section.imageAssetId ? <Image className="storefront-section-image" src={storefrontAssetUrl(section.imageAssetId)} alt={section.imageAlt || section.title} width={1200} height={500} unoptimized /> : null}
        <div><p className="eyebrow">BROWSE THE STORE</p><h2>{section.title}</h2><p>{section.body}</p></div>
        <div className="storefront-category-filter" role="group" aria-label="Filter by category">
          <button type="button" className={activeCategory ? 'secondary-button' : 'primary-button'} aria-pressed={!activeCategory} onClick={() => setActiveCategory('')}>All categories</button>
          {categories.map((category) => <button type="button" key={category} className={activeCategory === category ? 'primary-button' : 'secondary-button'} aria-pressed={activeCategory === category} onClick={() => setActiveCategory(category)}>{category}</button>)}
        </div>
        {blocks.map((block) => block.type === 'button'
          ? <a className="storefront-block-link" href={block.href ?? '#catalogue'} key={block.id}>{block.content} ↗</a>
          : block.type === 'badge'
            ? <span className="storefront-block-badge" key={block.id}>{block.content}</span>
            : <p className="storefront-section-block" key={block.id}>{block.content}</p>)}
      </section>;
    }

    if (section.type === 'promo_banner') {
      return <section className="storefront-promo-section storefront-page-section" key={section.id}>
        {section.imageAssetId ? <Image className="storefront-section-image" src={storefrontAssetUrl(section.imageAssetId)} alt={section.imageAlt || section.title} width={1200} height={500} unoptimized /> : null}
        <div><p className="eyebrow">FROM OUR STORE</p><h2>{section.title}</h2><p>{section.body}</p></div>
        {section.buttonLabel ? <a className="primary-button" href="#catalogue">{section.buttonLabel} ↗</a> : null}
        <div className="storefront-promo-blocks">{blocks.map((block) => block.type === 'button'
          ? <a className="storefront-block-link" href={block.href ?? '#catalogue'} key={block.id}>{block.content} ↗</a>
          : <span className={block.type === 'badge' ? 'storefront-block-badge' : ''} key={block.id}>{block.content}</span>)}</div>
      </section>;
    }

    if (section.type === 'benefits') {
      return <section className="storefront-benefits-section storefront-page-section" key={section.id}>
        {section.imageAssetId ? <Image className="storefront-section-image" src={storefrontAssetUrl(section.imageAssetId)} alt={section.imageAlt || section.title} width={1200} height={500} unoptimized /> : null}
        <div><h2>{section.title}</h2><p>{section.body}</p></div>
        <div className="storefront-benefits-list">{blocks.map((block) => block.type === 'button'
          ? <a className="storefront-block-link" href={block.href ?? '#catalogue'} key={block.id}>{block.content} ↗</a>
          : <span key={block.id}>{block.content}</span>)}</div>
      </section>;
    }

    if (section.type === 'faq') {
      return <section className="storefront-faq-section storefront-page-section" key={section.id}>
        {section.imageAssetId ? <Image className="storefront-section-image" src={storefrontAssetUrl(section.imageAssetId)} alt={section.imageAlt || section.title} width={1200} height={500} unoptimized /> : null}
        <div><p className="eyebrow">HELP & INFORMATION</p><h2>{section.title}</h2><p>{section.body}</p></div>
        <div>{blocks.map((block) => block.type === 'text'
          ? <details key={block.id}><summary>{block.content.split('?')[0].slice(0, 110)}?</summary><p>{block.content.includes('?') ? block.content.slice(block.content.indexOf('?') + 1).trim() : block.content}</p></details>
          : block.type === 'button'
            ? <a className="storefront-block-link" href={block.href ?? '#catalogue'} key={block.id}>{block.content} ↗</a>
            : <span className="storefront-block-badge" key={block.id}>{block.content}</span>)}</div>
      </section>;
    }

    return <footer className="storefront-custom-footer" key={section.id}>
      {section.imageAssetId ? <Image className="storefront-section-image" src={storefrontAssetUrl(section.imageAssetId)} alt={section.imageAlt || section.title} width={1200} height={500} unoptimized /> : null}
      <strong>{section.title}</strong><p>{section.body}</p>
      <div>{blocks.map((block) => block.type === 'button'
        ? <a className="storefront-block-link" href={block.href ?? '#catalogue'} key={block.id}>{block.content} ↗</a>
        : <span key={block.id}>{block.content}</span>)}</div>
    </footer>;
  }

  return (
    <main className={storefrontClass} style={storefrontStyle}>
      <header className="storefront-nav">
        <a className="brand" href={'/s/' + catalog.workspace.slug + '/' + catalog.store.slug}>
          {theme.brand.logoAssetId
            ? <Image className="storefront-brand-logo" src={storefrontAssetUrl(theme.brand.logoAssetId)} alt={catalog.store.name + ' logo'} width={34} height={34} unoptimized />
            : <span className="brandMark">{catalog.store.name.slice(0, 1).toUpperCase()}</span>}
          <span>{catalog.store.name}<span className="brandDot">.</span></span>
        </a>
        <nav className="storefront-page-nav" aria-label="Store pages">
          {theme.pages.filter((page) => page.enabled).map((page) => <a href={'/s/' + catalog.workspace.slug + '/' + catalog.store.slug + '/' + page.slug} key={page.id}>{page.title}</a>)}
        </nav>
        <span className="storefront-workspace">{catalog.workspace.name}</span>
        <a className="storefront-cart-link" href="#your-cart">Your cart · {cartLines.reduce((n, line) => n + line.quantity, 0)}</a>
      </header>

      <section className="storefront-body">
        <div className="storefront-page-sections" id="catalogue">
          {theme.sections.filter((section) => section.enabled).map(renderPublicSection)}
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
              <div className="storefront-total"><span>Delivery</span><strong>{selectedShippingOption ? formatMinorAmount(deliveryFeeMinor, 'NGN') : 'Get a live quote below'}</strong></div>
              {selectedShippingOption?.delivery_eta ? <p className="storefront-field-hint">Estimated delivery: {selectedShippingOption.delivery_eta}</p> : null}
              <div className="storefront-total storefront-grand-total"><span>Total</span><strong>{formatMinorAmount(orderTotalMinor, catalog.workspace.currency)}</strong></div>
            </div>
          ) : (
            <div className="storefront-cart-empty"><span>＋</span><p>Your cart is empty.</p><small>Add a product to begin checkout.</small></div>
          )}

          <form className="storefront-form" onSubmit={submitCheckout}>
            <h3>Delivery contact</h3>
            <label>Your name<input value={customerName} onChange={(event) => { setCustomerName(event.target.value); invalidateShippingQuote(); }} required minLength={2} maxLength={120} autoComplete="name" placeholder="Full name" /></label>
            <label>Email address<input value={customerEmail} onChange={(event) => { setCustomerEmail(event.target.value); invalidateShippingQuote(); }} required type="email" maxLength={254} autoComplete="email" placeholder="you@example.com" /></label>
            <label>Phone number<input value={customerPhone} onChange={(event) => { setCustomerPhone(event.target.value); invalidateShippingQuote(); }} required minLength={7} maxLength={40} type="tel" autoComplete="tel" placeholder="0801 234 5678 or +234 801 234 5678" /></label>
            <p className="storefront-field-hint">Use a Nigerian number your delivery courier can reach.</p>
            <h3>Delivery address</h3>
            <label>Street address<input value={addressLine1} onChange={(event) => { setAddressLine1(event.target.value); invalidateShippingQuote(); }} required minLength={5} maxLength={180} autoComplete="address-line1" placeholder="House number and street" /></label>
            <label>Apartment, suite or landmark (optional)<input value={addressLine2} onChange={(event) => { setAddressLine2(event.target.value); invalidateShippingQuote(); }} maxLength={120} autoComplete="address-line2" placeholder="Nearby landmark or unit" /></label>
            <div className="form-row">
              <label>City / LGA<input value={deliveryCity} onChange={(event) => { setDeliveryCity(event.target.value); invalidateShippingQuote(); }} required minLength={2} maxLength={80} autoComplete="address-level2" placeholder="City or local government area" /></label>
              <label>Delivery state
                <select value={deliveryRegion} onChange={(event) => { setDeliveryRegion(event.target.value); invalidateShippingQuote(); }} required autoComplete="address-level1">
                  <option value="">Select a state</option>
                  {NIGERIAN_STATES.map(([code, label]) => <option value={code} key={code}>{label}</option>)}
                </select>
              </label>
            </div>
            <label>Postal code (optional)<input value={postalCode} onChange={(event) => { setPostalCode(event.target.value); invalidateShippingQuote(); }} maxLength={16} autoComplete="postal-code" placeholder="Postal code" /></label>
            <label>Country<select value="NG" disabled><option value="NG">Nigeria</option></select></label>
            <button type="button" className="secondary-button full-width" onClick={fetchDeliveryQuotes} disabled={!cartLines.length || quotingDelivery || submitting || !deliveryRegion}>
              {quotingDelivery ? 'Checking courier prices…' : shippingOptions.length ? 'Refresh live delivery rates' : 'Get live delivery rates'}
            </button>
            <p className="storefront-field-hint">Rates are calculated for this cart, dispatch location and delivery address. They expire after 10 minutes.</p>
            {shippingOptions.length ? <div className="shipping-options" role="radiogroup" aria-label="Available delivery couriers">
              {shippingOptions.map((option) => {
                const optionKey = option.courier_id + ':' + option.service_code;
                return <label className="shipping-option-card" key={optionKey}>
                  <input type="radio" name="shipping_courier" checked={selectedCourierKey === optionKey} onChange={() => setSelectedCourierKey(optionKey)} />
                  <span className="shipping-option-details">
                    <strong>{option.courier_name}</strong>
                    <small>{option.service_type === 'pickup' ? 'Courier pickup' : 'Drop-off'}{option.delivery_eta ? ' · Delivery ' + option.delivery_eta : ''}</small>
                  </span>
                  <strong>{formatMinorAmount(option.customer_price_minor, 'NGN')}</strong>
                </label>;
              })}
            </div> : null}
            {selectedShippingOption ? <p className="storefront-field-hint">Selected courier: {selectedShippingOption.courier_name}. Delivery fee is {formatMinorAmount(deliveryFeeMinor, 'NGN')}.</p> : null}
            <label>Payment method
              <select value={provider} onChange={(event) => setProvider(event.target.value as 'paystack' | 'flutterwave')}>
                <option value="paystack">Paystack</option>
                <option value="flutterwave">Flutterwave</option>
              </select>
            </label>
            {error ? <p className="notice-error" role="alert">{error}</p> : null}
            <button className="primary-button full-width" type="submit" disabled={!cartLines.length || !shippingQuoteId || !selectedShippingOption || submitting || quotingDelivery}>
              {submitting ? 'Preparing secure checkout…' : shippingQuoteId && selectedShippingOption ? 'Pay ' + formatMinorAmount(orderTotalMinor, 'NGN') : 'Select a live courier quote first'}
            </button>
            <p className="storefront-privacy">Your payment is handled by the selected payment provider. This store never receives your card details.</p>
          </form>
        </aside>
      </section>


    </main>
  );
}
