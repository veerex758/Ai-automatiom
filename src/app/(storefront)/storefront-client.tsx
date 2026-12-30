'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { formatMinorAmount } from '@/lib/money';
import { NIGERIAN_STATES } from '@/lib/nigeria-states';
import { DEFAULT_STOREFRONT_THEME, type StorefrontTheme, type StorefrontSection } from '@/lib/storefront-theme';
import StorefrontSectionRenderer from '@/components/storefront/section-renderer';
import StorefrontProductGrid from '@/components/storefront/product-grid';
import StorefrontRenderer from '@/components/storefront/storefront-renderer';
import StorefrontVitals from '@/app/(storefront)/storefront-vitals';

type StorefrontVariant = {
  id: string;
  title: string;
  price_minor: number;
  currency: string;
  in_stock: boolean;
  available_quantity?: number;
  option_values?: Record<string, string>;
};

type StorefrontProduct = {
  id: string;
  category_id?: string | null;
  title: string;
  description: string | null;
  category: string | null;
  tags: string[];
  variants: StorefrontVariant[];
  image_url?: string | null;
};

type StorefrontCollection = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  product_ids: string[];
};

type StorefrontCatalog = {
  workspace: { slug: string; name: string; currency: string };
  store: { id: string; name: string; slug: string };
  products: StorefrontProduct[];
  collections?: StorefrontCollection[];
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

type DeliveryLocation = {
  latitude: number;
  longitude: number;
  accuracy_meters: number;
};

type Props = {
  catalog: StorefrontCatalog;
};

function recordGrowthEvent(eventType: 'add_to_cart' | 'checkout_started' | 'coupon_applied', workspaceSlug: string, storeSlug: string) {
  try {
    if (window.localStorage.getItem('commerce-analytics-consent') !== 'granted') return;
    const visitorKey = 'commerce-marketing-session';
    const visitorId = window.sessionStorage.getItem(visitorKey) || crypto.randomUUID();
    window.sessionStorage.setItem(visitorKey, visitorId);
    const shareToken = window.sessionStorage.getItem(`commerce-ref:${workspaceSlug}:${storeSlug}`);
    void fetch('/api/growth/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      keepalive: true,
      body: JSON.stringify({
        workspace_slug: workspaceSlug,
        store_slug: storeSlug,
        event_type: eventType,
        visitor_id: visitorId,
        ...(shareToken && /^[a-f0-9]{48}$/.test(shareToken) ? { share_token: shareToken } : {})
      })
    }).catch(() => undefined);
  } catch {
    // Growth analytics must never block the cart or checkout.
  }
}

export default function StorefrontClient({ catalog }: Props) {
  const theme = catalog.theme ?? DEFAULT_STOREFRONT_THEME;
  const storefrontAssetUrl = (assetId: string) => '/api/storefront/brand-media/' + encodeURIComponent(catalog.workspace.slug) + '/' + encodeURIComponent(catalog.store.slug) + '/' + encodeURIComponent(assetId);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [cartLoaded, setCartLoaded] = useState(false);
  const [cartSwitchRequired, setCartSwitchRequired] = useState(false);
  const [activeCartStore, setActiveCartStore] = useState<{ workspace_slug: string; store_slug: string; store_name?: string } | null>(null);
  const [cartReviewNotice, setCartReviewNotice] = useState('');
  const [cartPriceReviewRequired, setCartPriceReviewRequired] = useState(false);
  const [cartCatalogRefreshRequired, setCartCatalogRefreshRequired] = useState(false);
  const quoteRequestVersion = useRef(0);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeCategory, setActiveCategory] = useState('');
  const [activeCollection, setActiveCollection] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [addressLine1, setAddressLine1] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [deliveryCity, setDeliveryCity] = useState('');
  const [deliveryRegion, setDeliveryRegion] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [deliveryLocation, setDeliveryLocation] = useState<DeliveryLocation | null>(null);
  const [capturingLocation, setCapturingLocation] = useState(false);
  const [locationMessage, setLocationMessage] = useState('');
  const [shippingQuoteId, setShippingQuoteId] = useState('');
  const [shippingQuoteExpiresAt, setShippingQuoteExpiresAt] = useState<number | null>(null);
  const [shippingOptions, setShippingOptions] = useState<ShippingCourierOption[]>([]);
  const [selectedCourierKey, setSelectedCourierKey] = useState('');
  const [quotingDelivery, setQuotingDelivery] = useState(false);
  const [provider, setProvider] = useState<'paystack' | 'flutterwave'>('paystack');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [transactionalSmsOptIn, setTransactionalSmsOptIn] = useState(false);
  const [marketingEmailOptIn, setMarketingEmailOptIn] = useState(false);
  const [marketingSmsOptIn, setMarketingSmsOptIn] = useState(false);
  const [savingCart, setSavingCart] = useState(false);
  const [cartRecoveryMessage, setCartRecoveryMessage] = useState('');
  const [preserveEmptyCartStore, setPreserveEmptyCartStore] = useState(false);
  const [growthCartSessionId, setGrowthCartSessionId] = useState('');
  const [growthCartRecoveryToken, setGrowthCartRecoveryToken] = useState('');
  const [growthCartSourceSessionId, setGrowthCartSourceSessionId] = useState('');
  const [referralCode,setReferralCode]=useState('');
  const [couponCode, setCouponCode] = useState('');
  const [couponDiscountMinor, setCouponDiscountMinor] = useState(0);
  const [couponApplied, setCouponApplied] = useState(false);
  const [couponMessage, setCouponMessage] = useState('');
  const [validatingCoupon, setValidatingCoupon] = useState(false);

  const variants = useMemo(() => {
    return catalog.products.flatMap((product) =>
      product.variants.map((variant) => ({ product, variant }))
    );
  }, [catalog.products]);

  const activeCartStorageKey = 'commerce-active-cart-v1';
  const activeCartMigrationStorageKey = 'commerce-cart-single-store-migration-v1';
  const currentCartStore = { workspace_slug: catalog.workspace.slug, store_slug: catalog.store.slug, store_name: catalog.store.name };
  const cartStorageKey = `commerce-cart:${catalog.workspace.slug}:${catalog.store.slug}`;
  const cartPriceStorageKey = `commerce-cart-prices:${catalog.workspace.slug}:${catalog.store.slug}`;
  const growthCartSessionStorageKey = `commerce-growth-cart-id:${catalog.workspace.slug}:${catalog.store.slug}`;
  const growthCartRecoveryTokenStorageKey = `commerce-growth-cart-token:${catalog.workspace.slug}:${catalog.store.slug}`;
  const growthCartSourceSessionStorageKey = `commerce-growth-cart-source:${catalog.workspace.slug}:${catalog.store.slug}`;

  useEffect(() => {
    try {
      const hasItems = (key: string) => {
        try {
          const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? 'null');
          return Boolean(value && typeof value === 'object' && !Array.isArray(value)
            && Object.values(value as Record<string, unknown>).some((quantity) => Number.isInteger(quantity) && Number(quantity) > 0));
        } catch { return false; }
      };
      let active: { workspace_slug: string; store_slug: string; store_name?: string } | null = null;
      try {
        const saved = JSON.parse(window.localStorage.getItem(activeCartStorageKey) ?? 'null') as unknown;
        if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
          const value = saved as Record<string, unknown>;
          if (typeof value.workspace_slug === 'string' && typeof value.store_slug === 'string') {
            active = { workspace_slug: value.workspace_slug, store_slug: value.store_slug,
              ...(typeof value.store_name === 'string' ? { store_name: value.store_name } : {}) };
          }
        }
      } catch { active = null; }

      // Migrate older per-store carts into a single active-cart pointer. This
      // preserves an existing cart rather than silently discarding it.
      if (!active && window.localStorage.getItem(activeCartMigrationStorageKey) !== 'true') {
        const legacyKeys: string[] = [];
        for (let index = 0; index < window.localStorage.length; index++) {
          const key = window.localStorage.key(index);
          if (key?.startsWith('commerce-cart:') && hasItems(key)) legacyKeys.push(key);
        }
        legacyKeys.sort();
        const currentHasItems = hasItems(cartStorageKey);
        const chosen = currentHasItems ? cartStorageKey : legacyKeys[0];
        if (chosen) {
          const parts = chosen.slice('commerce-cart:'.length).split(':');
          if (parts.length === 2 && parts.every(Boolean)) {
            active = { workspace_slug: parts[0], store_slug: parts[1],
              ...(parts[0] === currentCartStore.workspace_slug && parts[1] === currentCartStore.store_slug
                ? { store_name: currentCartStore.store_name } : {}) };
            window.localStorage.setItem(activeCartStorageKey, JSON.stringify(active));
          }
        }
        window.localStorage.setItem(activeCartMigrationStorageKey, 'true');
      }

      if (active && (active.workspace_slug !== currentCartStore.workspace_slug || active.store_slug !== currentCartStore.store_slug)) {
        setActiveCartStore(active);
        setCartSwitchRequired(true);
        setCart({});
      } else {
        setActiveCartStore(currentCartStore);
        setCartSwitchRequired(false);
        const raw = window.localStorage.getItem(cartStorageKey);
        if (raw) {
          const parsed: unknown = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const availableById = new Map(variants.filter(({ variant }) => variant.in_stock)
              .map(({ variant }) => [variant.id, variant]));
            const oldPrices: Record<string, unknown> = (() => {
              try {
                const saved = JSON.parse(window.localStorage.getItem(cartPriceStorageKey) ?? 'null');
                return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved as Record<string, unknown> : {};
              } catch { return {}; }
            })();
            const restored: Record<string, number> = {};
            const currentPrices: Record<string, number> = {};
            let changed = false;
            for (const [variantId, quantity] of Object.entries(parsed)) {
              const variant = availableById.get(variantId);
              if (variant && Number.isInteger(quantity) && Number(quantity) > 0) {
                const maxAvailable = Number.isSafeInteger(variant.available_quantity)
                  ? Math.min(100, Math.max(0, Number(variant.available_quantity))) : 100;
                restored[variantId] = Math.min(Number(quantity), maxAvailable);
                currentPrices[variantId] = Number(variant.price_minor);
                if (Number(quantity) > maxAvailable
                  || !Number.isSafeInteger(oldPrices[variantId])
                  || Number(oldPrices[variantId]) !== Number(variant.price_minor)) changed = true;
              } else if (Number.isInteger(quantity) && Number(quantity) > 0) {
                changed = true;
              }
            }
            setCart(restored);
            if (changed) {
              setCartReviewNotice('Some cart items changed price or availability. We updated your cart to the current catalogue; review the new totals before checkout.');
              setCartPriceReviewRequired(true);
            }
            if (Object.keys(currentPrices).length) window.localStorage.setItem(cartPriceStorageKey, JSON.stringify(currentPrices));
            else window.localStorage.removeItem(cartPriceStorageKey);
          }
        }
        if (Object.keys(JSON.parse(raw ?? 'null') ?? {}).length) {
          window.localStorage.setItem(activeCartStorageKey, JSON.stringify(currentCartStore));
        } else if (active && active.workspace_slug === currentCartStore.workspace_slug && active.store_slug === currentCartStore.store_slug) {
          window.localStorage.setItem(activeCartStorageKey, JSON.stringify(currentCartStore));
        }
      }
    } catch {
      // Storage may be unavailable or contain invalid JSON; the in-memory cart remains usable.
    } finally {
      setCartLoaded(true);
    }
  }, [activeCartStorageKey, cartPriceStorageKey, cartStorageKey, currentCartStore.workspace_slug, currentCartStore.store_slug, currentCartStore.store_name, variants]);

  useEffect(() => {
    if (!cartLoaded) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== activeCartStorageKey && event.key !== cartStorageKey
        && !event.key?.startsWith('commerce-cart:') && !event.key?.startsWith('commerce-cart-prices:')) return;
      try {
        const raw = window.localStorage.getItem(activeCartStorageKey);
        const value = raw ? JSON.parse(raw) as unknown : null;
        const active = value && typeof value === 'object' && !Array.isArray(value)
          ? value as { workspace_slug?: unknown; store_slug?: unknown; store_name?: unknown } : null;
        if (active && typeof active.workspace_slug === 'string' && typeof active.store_slug === 'string') {
          if ((active.workspace_slug !== currentCartStore.workspace_slug || active.store_slug !== currentCartStore.store_slug)) {
            setActiveCartStore({ workspace_slug: active.workspace_slug, store_slug: active.store_slug,
              ...(typeof active.store_name === 'string' ? { store_name: active.store_name } : {}) });
            setCartSwitchRequired(true);
            setCart({});
            return;
          }
          if (active.workspace_slug === currentCartStore.workspace_slug && active.store_slug === currentCartStore.store_slug) {
            const ownRaw = window.localStorage.getItem(cartStorageKey);
            const ownCart = ownRaw ? JSON.parse(ownRaw) as Record<string, number> : {};
            const oldPricesRaw = window.localStorage.getItem(cartPriceStorageKey);
            const oldPricesValue: unknown = oldPricesRaw ? JSON.parse(oldPricesRaw) : null;
            const oldPrices = oldPricesValue && typeof oldPricesValue === 'object' && !Array.isArray(oldPricesValue)
              ? oldPricesValue as Record<string, unknown> : {};
            const availableById = new Map(variants.filter(({ variant }) => variant.in_stock).map(({ variant }) => [variant.id, variant]));
            const safeCart: Record<string, number> = {};
            const currentPrices: Record<string, number> = {};
            let changed = false;
            for (const [variantId, quantity] of Object.entries(ownCart && typeof ownCart === 'object' && !Array.isArray(ownCart) ? ownCart : {})) {
              const variant = availableById.get(variantId);
              if (variant && Number.isInteger(quantity) && Number(quantity) > 0) {
                const maxAvailable = Number.isSafeInteger(variant.available_quantity)
                  ? Math.min(100, Math.max(0, Number(variant.available_quantity))) : 100;
                safeCart[variantId] = Math.min(Number(quantity), maxAvailable);
                currentPrices[variantId] = Number(variant.price_minor);
                if (Number(quantity) > maxAvailable
                  || !Number.isSafeInteger(oldPrices[variantId])
                  || Number(oldPrices[variantId]) !== Number(variant.price_minor)) changed = true;
              } else if (Number.isInteger(quantity) && Number(quantity) > 0) changed = true;
            }
            window.localStorage.setItem(cartPriceStorageKey, JSON.stringify(currentPrices));
            setCart(safeCart);
            setCartPriceReviewRequired(changed);
            setCartCatalogRefreshRequired(false);
            setCartReviewNotice(changed ? 'Your cart changed in another tab or the catalogue was updated. Review the latest prices and availability before checkout.' : '');
            setActiveCartStore(currentCartStore);
            setCartSwitchRequired(false);
            return;
          }
        }
        setCart({});
        setCartReviewNotice('');
        setCartPriceReviewRequired(false);
        setCartCatalogRefreshRequired(false);
        setActiveCartStore(null);
        setCartSwitchRequired(false);
      } catch {
        setError('Your cart changed in another tab. Reload this page before continuing.');
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [activeCartStorageKey, cartLoaded, cartPriceStorageKey, cartStorageKey, currentCartStore.workspace_slug, currentCartStore.store_slug, currentCartStore.store_name, variants]);

  useEffect(() => {
    if (!cartLoaded || cartSwitchRequired) return;
    try {
      if (Object.keys(cart).length) {
        // Once the customer adds an item after an explicit store switch,
        // normal empty-cart cleanup semantics resume.
        if (preserveEmptyCartStore) setPreserveEmptyCartStore(false);
        window.localStorage.setItem(cartStorageKey, JSON.stringify(cart));
        const currentPrices = Object.fromEntries(variants
          .filter(({ variant }) => Object.prototype.hasOwnProperty.call(cart, variant.id))
          .map(({ variant }) => [variant.id, Number(variant.price_minor)]));
        window.localStorage.setItem(cartPriceStorageKey, JSON.stringify(currentPrices));
        window.localStorage.setItem(activeCartStorageKey, JSON.stringify(currentCartStore));
        setActiveCartStore(currentCartStore);
      } else {
        window.localStorage.removeItem(cartStorageKey);
        window.localStorage.removeItem(cartPriceStorageKey);
        const saved = JSON.parse(window.localStorage.getItem(activeCartStorageKey) ?? 'null') as { workspace_slug?: string; store_slug?: string } | null;
        if (!preserveEmptyCartStore
          && saved?.workspace_slug === currentCartStore.workspace_slug
          && saved?.store_slug === currentCartStore.store_slug) {
          window.localStorage.removeItem(activeCartStorageKey);
          setActiveCartStore(null);
        }
      }
    } catch {
      // A blocked or full browser storage quota must not block shopping or checkout.
    }
  }, [activeCartStorageKey, cart, cartLoaded, cartPriceStorageKey, cartStorageKey, cartSwitchRequired, currentCartStore.workspace_slug, currentCartStore.store_slug, currentCartStore.store_name, preserveEmptyCartStore, variants]);
  useEffect(() => {
    try {
      const key=`commerce-referral-code:${catalog.workspace.slug}:${catalog.store.slug}`;
      const queryCode=new URLSearchParams(window.location.search).get('referral_code');
      const stored=window.sessionStorage.getItem(key);
      const candidate=(queryCode??stored??'').trim().toUpperCase();
      if (/^[A-Z0-9]{6,16}$/.test(candidate)) {
        setReferralCode(candidate);
        window.sessionStorage.setItem(key,candidate);
      }
    } catch {
      // Referral codes are still available as a manually entered checkout field.
    }
  },[catalog.workspace.slug,catalog.store.slug]);

  useEffect(() => {
    if (!shippingQuoteExpiresAt) return;
    const remaining = shippingQuoteExpiresAt - Date.now();
    if (remaining <= 0) {
      invalidateShippingQuote();
      setError('Your delivery quote has expired. Request fresh courier rates before checkout.');
      return;
    }
    const timer = window.setTimeout(() => {
      invalidateShippingQuote();
      setError('Your delivery quote has expired. Request fresh courier rates before checkout.');
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [shippingQuoteExpiresAt]);

  useEffect(() => {
    if (!cartLoaded || cartSwitchRequired) return;
    let active = true;
    const cleanRecoveryParameter = () => {
      const url = new URL(window.location.href);
      url.searchParams.delete('commerce_recover');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    };
    try {
      const existingCartId = window.sessionStorage.getItem(growthCartSessionStorageKey);
      const existingToken = window.sessionStorage.getItem(growthCartRecoveryTokenStorageKey);
      const existingSourceId = window.sessionStorage.getItem(growthCartSourceSessionStorageKey);
      if (existingCartId && /^[0-9a-f-]{36}$/i.test(existingCartId)) setGrowthCartSessionId(existingCartId);
      if (existingToken && /^[a-f0-9]{64}$/.test(existingToken)) setGrowthCartRecoveryToken(existingToken);
      if (existingSourceId && /^[0-9a-f-]{36}$/i.test(existingSourceId)) setGrowthCartSourceSessionId(existingSourceId);
    } catch {
      // Recovery still works in memory if browser storage is unavailable.
    }
    const params = new URLSearchParams(window.location.search);
    const token = params.get('commerce_recover');
    if (!token) return () => { active = false; };
    if (!/^[a-f0-9]{64}$/.test(token)) {
      cleanRecoveryParameter();
      setCartRecoveryMessage('This saved-cart link is invalid.');
      return () => { active = false; };
    }
    void fetch('/api/growth/cart-sessions/restore?token=' + encodeURIComponent(token), {
      method: 'GET', cache: 'no-store'
    }).then(async (response) => {
      const result = await response.json().catch(() => ({})) as {
        items?: Array<{variant_id:string;quantity:number}>;
        cart_session_id?:string;
        recovery_token?:string;
        error?:string;
      };
      if (!active) return;
      if (!response.ok || !Array.isArray(result.items) || typeof result.cart_session_id !== 'string' || typeof result.recovery_token !== 'string') {
        setCartRecoveryMessage(result.error ?? 'This saved cart can no longer be restored.');
        return;
      }
      // Capture validated fields before entering the async lock callback so
      // TypeScript and runtime closure narrowing remain explicit.
      const restoredItems = result.items;
      const restoredCartSessionId = result.cart_session_id;
      const restoredRecoveryToken = result.recovery_token;
      await withActiveCartLock(() => {
        if (!ensureActiveCartStore()) {
          setCartRecoveryMessage('Another store already has your active cart. Return to it or clear it before restoring this saved cart.');
          return;
        }
        const availableById = new Map(variants.filter(({variant}) => variant.in_stock).map(({variant}) => [variant.id, variant]));
        const restored: Record<string,number> = {};
        const currentPrices: Record<string,number> = {};
        let stockChanged = false;
        for (const item of restoredItems) {
          const variant = availableById.get(item.variant_id);
          if (!variant || !Number.isInteger(item.quantity) || item.quantity<=0) {
            stockChanged = true;
            continue;
          }
          const maximum = Number.isSafeInteger(variant.available_quantity)
            ? Math.min(100,Math.max(0,Number(variant.available_quantity))) : 100;
          const quantity = Math.min(item.quantity,maximum);
          if (quantity < item.quantity) stockChanged = true;
          if (quantity > 0) {
            restored[item.variant_id]=quantity;
            currentPrices[item.variant_id]=Number(variant.price_minor);
          }
        }
        if (!Object.keys(restored).length) {
          setCartRecoveryMessage('The products in this saved cart are no longer available.');
          return;
        }
        try {
          window.localStorage.setItem(cartStorageKey,JSON.stringify(restored));
          window.localStorage.setItem(cartPriceStorageKey,JSON.stringify(currentPrices));
          window.localStorage.setItem(activeCartStorageKey,JSON.stringify(currentCartStore));
          window.sessionStorage.setItem(growthCartSessionStorageKey,restoredCartSessionId);
          window.sessionStorage.setItem(growthCartRecoveryTokenStorageKey,restoredRecoveryToken);
          window.sessionStorage.removeItem(growthCartSourceSessionStorageKey);
        } catch {
          setCartRecoveryMessage('Your browser could not safely restore this cart. Enable site storage and try again.');
          return;
        }
        setCart(restored);
        setCartPriceReviewRequired(true);
        setCartReviewNotice(stockChanged
          ? 'Some items in your saved cart are no longer available in the previous quantity. Review the updated stock and current prices.'
          : 'Your saved cart has been restored. Review the current catalogue prices before checkout.');
        setCartCatalogRefreshRequired(false);
        setGrowthCartSessionId(restoredCartSessionId);
        setGrowthCartRecoveryToken(restoredRecoveryToken);
        setGrowthCartSourceSessionId('');
        setCartRecoveryMessage('Your saved cart has been restored. Review current prices and delivery options before checkout.');
        cleanRecoveryParameter();
      });
    }).catch(() => {
      if (active) setCartRecoveryMessage('Cart recovery is temporarily unavailable. Please retry the link.');
    });
    return () => { active = false; };
  }, [cartLoaded, cartSwitchRequired, growthCartSessionStorageKey, growthCartRecoveryTokenStorageKey, growthCartSourceSessionStorageKey, variants]);

  const categories = useMemo(() => Array.from(new Set(
    catalog.products.map((product) => product.category?.trim()).filter((value): value is string => Boolean(value))
  )).sort((a, b) => a.localeCompare(b)), [catalog.products]);

  const visibleProducts = useMemo(() => {
    const query = searchTerm.trim().toLocaleLowerCase();
    return catalog.products.filter((product) => {
      if (activeCategory && product.category !== activeCategory) return false;
      if (activeCollection) {
        const selectedCollection = (catalog.collections ?? []).find((collection) => collection.id === activeCollection);
        if (!selectedCollection?.product_ids.includes(product.id)) return false;
      }
      if (!query) return true;
      return [
        product.title,
        product.description ?? '',
        product.category ?? '',
        ...product.tags,
        ...product.variants.map((variant) => variant.title)
      ].some((value) => value.toLocaleLowerCase().includes(query));
    });
  }, [catalog.products, catalog.collections, searchTerm, activeCategory, activeCollection]);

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
  const quoteIsFresh = Boolean(shippingQuoteId && shippingQuoteExpiresAt && Date.now() < shippingQuoteExpiresAt);
  const selectedShippingOption = quoteIsFresh ? shippingOptions.find((option) =>
    selectedCourierKey === option.courier_id + ':' + option.service_code
  ) : undefined;
  const deliveryFeeMinor = selectedShippingOption?.customer_price_minor ?? 0;
  const orderTotalMinor = Math.max(0, totalMinor - (couponApplied ? couponDiscountMinor : 0)) + deliveryFeeMinor;

  function invalidateShippingQuote() {
    quoteRequestVersion.current += 1;
    setShippingQuoteId('');
    setShippingQuoteExpiresAt(null);
    setShippingOptions([]);
    setSelectedCourierKey('');
    setIdempotencyKey('');
  }

  function cancelSavedCartRecovery() {
    const cartId=growthCartSessionId;
    const recoveryToken=growthCartRecoveryToken;
    try {
      window.sessionStorage.removeItem(growthCartSessionStorageKey);
      window.sessionStorage.removeItem(growthCartRecoveryTokenStorageKey);
      window.sessionStorage.removeItem(growthCartSourceSessionStorageKey);
    } catch {}
    setGrowthCartSessionId('');
    setGrowthCartRecoveryToken('');
    setGrowthCartSourceSessionId('');
    if (cartId && recoveryToken) {
      void fetch('/api/growth/cart-sessions/cancel',{
        method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
        body:JSON.stringify({cart_session_id:cartId,recovery_token:recoveryToken})
      }).catch(()=>undefined);
    }
  }

  async function saveCartForRecovery() {
    if (savingCart || !cartLines.length) return;
    if (customerName.trim().length<2) {
      setCartRecoveryMessage('Enter your name before saving this cart.');
      return;
    }
    if ((!marketingEmailOptIn&&!marketingSmsOptIn)
      || (marketingEmailOptIn&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim()))
      || (marketingSmsOptIn&&(customerPhone.trim().length<7||customerPhone.trim().length>40))) {
      setCartRecoveryMessage('Choose an email or SMS reminder and provide the matching contact detail.');
      return;
    }
    setSavingCart(true);
    setCartRecoveryMessage('');
    try {
      let sessionId=growthCartSourceSessionId;
      if (!sessionId) {
        sessionId=crypto.randomUUID();
        setGrowthCartSourceSessionId(sessionId);
        try { window.sessionStorage.setItem(growthCartSourceSessionStorageKey,sessionId); } catch {}
      }
      const response=await fetch('/api/growth/cart-sessions',{
        method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
        body:JSON.stringify({
          workspace_slug:catalog.workspace.slug,store_slug:catalog.store.slug,session_id:sessionId,
          customer:{name:customerName,email:customerEmail,phone:customerPhone},
          email_opt_in:marketingEmailOptIn,sms_opt_in:marketingSmsOptIn,
          items:cartLines.map(line=>({variant_id:line.variant.id,quantity:line.quantity}))
        })
      });
      const result=await response.json().catch(()=>({})) as {
        ok?:boolean;cart_session_id?:string;recovery_token?:string;message?:string;error?:string;recovery_enabled?:boolean;
      };
      if (!response.ok || result.ok!==true || typeof result.cart_session_id!=='string' || typeof result.recovery_token!=='string') {
        setCartRecoveryMessage(result.error??'Your cart could not be saved. Please retry.');
        return;
      }
      setGrowthCartSessionId(result.cart_session_id);
      setGrowthCartRecoveryToken(result.recovery_token);
      try {
        window.sessionStorage.setItem(growthCartSessionStorageKey,result.cart_session_id);
        window.sessionStorage.setItem(growthCartRecoveryTokenStorageKey,result.recovery_token);
      } catch {}
      setCartRecoveryMessage(result.message??'Your cart has been saved.');
    } catch {
      setCartRecoveryMessage('Cart saving is temporarily unavailable. Please retry.');
    } finally {
      setSavingCart(false);
    }
  }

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

  async function clearPreviousCartAndSwitch() {
    await withActiveCartLock(() => {
    const previous = activeCartStore;
    if (previous) {
      const oldIdKey = `commerce-growth-cart-id:${previous.workspace_slug}:${previous.store_slug}`;
      const oldTokenKey = `commerce-growth-cart-token:${previous.workspace_slug}:${previous.store_slug}`;
      let oldId = '';
      let oldToken = '';
      try {
        oldId = window.sessionStorage.getItem(oldIdKey) ?? '';
        oldToken = window.sessionStorage.getItem(oldTokenKey) ?? '';
      } catch { /* Browser storage may be disabled. */ }
      if (oldId && oldToken) {
        void fetch('/api/growth/cart-sessions/cancel', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
          body: JSON.stringify({ cart_session_id: oldId, recovery_token: oldToken })
        }).catch(() => undefined);
      }
    }
    try {
      window.localStorage.removeItem(cartStorageKey);
      window.localStorage.removeItem(cartPriceStorageKey);
      for (let index = window.localStorage.length - 1; index >= 0; index--) {
        const key = window.localStorage.key(index);
        if (key?.startsWith('commerce-cart:') || key?.startsWith('commerce-cart-prices:')) window.localStorage.removeItem(key);
      }
      for (let index = window.sessionStorage.length - 1; index >= 0; index--) {
        const key = window.sessionStorage.key(index);
        if (key?.startsWith('commerce-growth-cart-')) window.sessionStorage.removeItem(key);
      }
      window.localStorage.setItem(activeCartStorageKey, JSON.stringify(currentCartStore));
    } catch {
      setError('Your browser could not switch carts safely. Please enable site storage and try again.');
      return;
    }
    setPreserveEmptyCartStore(true);
    setCart({});
    setCartReviewNotice('');
    setCartPriceReviewRequired(false);
    setCartCatalogRefreshRequired(false);
    setActiveCartStore(currentCartStore);
    setCartSwitchRequired(false);
    setGrowthCartSessionId('');
    setGrowthCartRecoveryToken('');
    setGrowthCartSourceSessionId('');
    setCouponApplied(false);
    setCouponDiscountMinor(0);
    setCouponMessage('');
    setIdempotencyKey('');
    invalidateShippingQuote();
    setError('Your previous store cart was cleared. You can now shop this store.');
    });
  }

  function ensureActiveCartStore(): boolean {
    if (cartSwitchRequired) return false;
    try {
      const raw = window.localStorage.getItem(activeCartStorageKey);
      const value = raw ? JSON.parse(raw) as unknown : null;
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const pointer = value as { workspace_slug?: unknown; store_slug?: unknown; store_name?: unknown };
        if (typeof pointer.workspace_slug === 'string' && typeof pointer.store_slug === 'string'
          && (pointer.workspace_slug !== currentCartStore.workspace_slug || pointer.store_slug !== currentCartStore.store_slug)) {
          setActiveCartStore({ workspace_slug: pointer.workspace_slug, store_slug: pointer.store_slug,
            ...(typeof pointer.store_name === 'string' ? { store_name: pointer.store_name } : {}) });
          setCartSwitchRequired(true);
          setCart({});
          setError('A different store cart became active in another tab. Return to it or clear it before continuing.');
          return false;
        }
      }
      // Write synchronously before updating React state so a second tab cannot
      // claim the active-cart slot during the state-update/effect gap.
      window.localStorage.setItem(activeCartStorageKey, JSON.stringify(currentCartStore));
      return true;
    } catch {
      setError('Your browser cannot safely save the active store cart. Enable site storage and try again.');
      return false;
    }
  }

  async function changeQuantity(variantId: string, amount: number) {
    if (!cartLoaded || cartSwitchRequired) return;
    await withActiveCartLock(() => {
      if (!ensureActiveCartStore()) return;
      const selected = variants.find(({ variant }) => variant.id === variantId)?.variant;
      if (!selected) return;
      let stored: unknown = null;
      try { stored = JSON.parse(window.localStorage.getItem(cartStorageKey) ?? 'null'); } catch { stored = null; }
      const current = stored && typeof stored === 'object' && !Array.isArray(stored)
        ? { ...(stored as Record<string, number>) } : { ...cart };
      const existingQuantity = Number(current[variantId] ?? 0);
      const safeExistingQuantity = Number.isInteger(existingQuantity) && existingQuantity > 0 ? existingQuantity : 0;
      const requestedQuantity = safeExistingQuantity + amount;
      const maximum = Number.isSafeInteger(selected.available_quantity)
        ? Math.min(100, Math.max(0, Number(selected.available_quantity))) : 100;
      if (amount > 0 && (!selected.in_stock || requestedQuantity > maximum)) {
        setError(selected.in_stock
          ? `Only ${maximum} unit${maximum === 1 ? '' : 's'} of this option are currently available.`
          : 'This option is currently unavailable.');
        return;
      }
      if (requestedQuantity <= 0) delete current[variantId];
      else current[variantId] = Math.min(requestedQuantity, maximum, 100);

      const currentPrices: Record<string, number> = {};
      for (const line of variants) {
        if (Object.prototype.hasOwnProperty.call(current, line.variant.id)) {
          currentPrices[line.variant.id] = Number(line.variant.price_minor);
        }
      }
      try {
        if (Object.keys(current).length) window.localStorage.setItem(cartStorageKey, JSON.stringify(current));
        else window.localStorage.removeItem(cartStorageKey);
        if (Object.keys(currentPrices).length) window.localStorage.setItem(cartPriceStorageKey, JSON.stringify(currentPrices));
        else window.localStorage.removeItem(cartPriceStorageKey);
        window.localStorage.setItem(activeCartStorageKey, JSON.stringify(currentCartStore));
      } catch {
        setError('Your browser could not safely save this cart. Enable site storage and try again.');
        return;
      }
      setCart(current);
      invalidateShippingQuote();
      setError('');
      if (growthCartSessionId) cancelSavedCartRecovery();
      if (amount > 0) recordGrowthEvent('add_to_cart', catalog.workspace.slug, catalog.store.slug);
      setCouponApplied(false);
      setCouponDiscountMinor(0);
      if (couponCode) setCouponMessage('Cart changed. Apply the coupon again to recheck eligibility.');
    });
  }

  async function applyCoupon() {
    const code = couponCode.trim().toUpperCase();
    if (!code || validatingCoupon || !cartLines.length) return;
    setValidatingCoupon(true);
    setCouponMessage('');
    try {
      const response = await fetch('/api/storefront/coupons/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          workspace_slug: catalog.workspace.slug,
          store_slug: catalog.store.slug,
          code,
          items: cartLines.map((line) => ({ variant_id: line.variant.id, quantity: line.quantity }))
        })
      });
      const result = await response.json().catch(() => ({})) as {
        valid?: boolean; discount_minor?: number; error?: string;
      };
      if (!response.ok || result.valid !== true || !Number.isSafeInteger(Number(result.discount_minor))) {
        setCouponApplied(false);
        setCouponDiscountMinor(0);
        setCouponMessage(result.error ?? 'This coupon is not valid for the current cart.');
        setIdempotencyKey('');
        return;
      }
      setCouponCode(code);
      setCouponDiscountMinor(Math.max(0, Number(result.discount_minor)));
      setCouponApplied(true);
      setCouponMessage('Coupon checked. The final discount is revalidated and reserved securely at checkout.');
      setIdempotencyKey('');
      recordGrowthEvent('coupon_applied', catalog.workspace.slug, catalog.store.slug);
    } catch {
      setCouponApplied(false);
      setCouponDiscountMinor(0);
      setCouponMessage('Coupon validation is temporarily unavailable. Please retry.');
    } finally {
      setValidatingCoupon(false);
    }
  }

  function changeDeliveryAddress(setter: (value: string) => void, value: string) {
    setter(value);
    if (deliveryLocation) {
      setDeliveryLocation(null);
      setLocationMessage('The address changed, so the earlier GPS point was cleared. Share your location again to use it for this address.');
    }
    invalidateShippingQuote();
  }

  function captureDeliveryLocation() {
    if (capturingLocation || submitting || quotingDelivery) return;
    if (!navigator.geolocation) {
      setLocationMessage('This browser does not support location sharing. You can continue with your typed address.');
      return;
    }

    setCapturingLocation(true);
    setLocationMessage('Requesting a one-time location reading…');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
          || !Number.isFinite(accuracy) || accuracy < 1 || accuracy > 250) {
          setDeliveryLocation(null);
          setLocationMessage('Your device could not provide a precise enough location (250 metres or better). You can continue with your typed address.');
          setCapturingLocation(false);
          return;
        }

        const accuracyMeters = Math.ceil(accuracy);
        setDeliveryLocation({
          latitude: Number(latitude.toFixed(6)),
          longitude: Number(longitude.toFixed(6)),
          accuracy_meters: accuracyMeters
        });
        invalidateShippingQuote();
        setLocationMessage(`Location ready (device-reported accuracy about ${accuracyMeters} m). It will be sent once to Shipbubble to help validate this delivery address; Commerce does not keep a GPS history.`);
        setCapturingLocation(false);
      },
      (geoError) => {
        setDeliveryLocation(null);
        const message = geoError.code === 1
          ? 'Location permission was not granted. You can continue with your typed address.'
          : geoError.code === 3
            ? 'The location request timed out. Try again or continue with your typed address.'
            : 'Your current location is unavailable. You can continue with your typed address.';
        setLocationMessage(message);
        setCapturingLocation(false);
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 }
    );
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
    const requestVersion = quoteRequestVersion.current;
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
          ...(deliveryLocation ? { delivery_location: deliveryLocation } : {}),
          items: cartLines.map((line) => ({ variant_id: line.variant.id, quantity: line.quantity, expected_price_minor: Number(line.variant.price_minor) }))
        })
      });

      const result = await response.json().catch(() => ({})) as {
        quote_id?: string;
        expires_at?: string;
        courier_options?: ShippingCourierOption[];
        error?: string;
      };
      const expiresAt = typeof result.expires_at === 'string' ? Date.parse(result.expires_at) : Number.NaN;
      if (requestVersion !== quoteRequestVersion.current) return;
      if (!response.ok || !result.quote_id || !Number.isFinite(expiresAt) || expiresAt <= Date.now()
        || !Array.isArray(result.courier_options) || !result.courier_options.length) {
        if (response.status === 409 && /price|availab/i.test(result.error ?? '')) {
          setCartCatalogRefreshRequired(true);
          setCartPriceReviewRequired(true);
          setCartReviewNotice('A product price or availability changed while you were shopping. Refresh the catalogue to review the latest items and prices.');
        }
        setError(result.error ?? 'Live delivery rates could not be loaded. Request a fresh quote and try again.');
        return;
      }

      setShippingQuoteId(result.quote_id);
      setShippingQuoteExpiresAt(expiresAt);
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
    if (cartCatalogRefreshRequired) {
      setError('Refresh the catalogue to load the latest prices and availability before continuing.');
      return;
    }
    if (cartPriceReviewRequired) {
      setError('Review and acknowledge the updated cart prices and availability before continuing.');
      return;
    }
    if (!shippingQuoteId || !shippingQuoteExpiresAt || Date.now() >= shippingQuoteExpiresAt || !selectedShippingOption) {
      invalidateShippingQuote();
      setError('Your delivery quote is missing or expired. Request fresh courier rates before continuing.');
      return;
    }

    const key = idempotencyKey || crypto.randomUUID();
    setIdempotencyKey(key);
    setSubmitting(true);
    setError('');
    recordGrowthEvent('checkout_started', catalog.workspace.slug, catalog.store.slug);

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
          ...(deliveryLocation ? { delivery_location: deliveryLocation } : {}),
          items: cartLines.map((line) => ({
            variant_id: line.variant.id,
            quantity: line.quantity,
            expected_price_minor: Number(line.variant.price_minor)
          })), 
          provider,
          shipping_quote_id: shippingQuoteId,
          selected_courier_id: selectedShippingOption.courier_id,
          selected_service_code: selectedShippingOption.service_code,
          idempotency_key: key,
          transactional_sms_opt_in: transactionalSmsOptIn,
          ...(growthCartSessionId ? { growth_cart_session_id: growthCartSessionId } : {}),
          ...(referralCode.trim() ? { referral_code: referralCode.trim().toUpperCase() } : {}),
          ...(window.localStorage.getItem('commerce-analytics-consent')==='granted'
            && window.sessionStorage.getItem('commerce-marketing-session')
            && /^[0-9a-f-]{36}$/i.test(window.sessionStorage.getItem('commerce-marketing-session')!)
            ? { growth_visitor_id: window.sessionStorage.getItem('commerce-marketing-session') }
            : {}),
          ...(couponApplied && couponCode ? { coupon_code: couponCode } : {}),
          ...(window.sessionStorage.getItem(`commerce-ref:${catalog.workspace.slug}:${catalog.store.slug}`)
            ? { attribution_token: window.sessionStorage.getItem(`commerce-ref:${catalog.workspace.slug}:${catalog.store.slug}`) }
            : {})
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

      if (response.status === 409 && /price|availab/i.test(result.error ?? '')) {
        setCartCatalogRefreshRequired(true);
        setCartPriceReviewRequired(true);
        setCartReviewNotice('A product price or availability changed while you were checking out. Refresh the catalogue to review the latest items and prices.');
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
    if (section.type === 'featured_products') {
      const featuredContent = catalog.products.length ? <>
        <label className="storefront-search">Search products
          <input type="search" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} maxLength={80} placeholder="Search products and variants" aria-label="Search products" />
        </label>
        {(catalog.collections ?? []).length ? <div className="storefront-collection-filter" role="group" aria-label="Filter by collection">
          <button type="button" className={activeCollection ? 'secondary-button' : 'primary-button'} aria-pressed={!activeCollection} onClick={() => setActiveCollection('')}>All products</button>
          {(catalog.collections ?? []).map((collection) => <button type="button" key={collection.id} className={activeCollection === collection.id ? 'primary-button' : 'secondary-button'} aria-pressed={activeCollection === collection.id} onClick={() => { setActiveCollection(collection.id); setActiveCategory(''); }}>{collection.name}</button>)}
        </div> : null}
        {visibleProducts.length ? <StorefrontProductGrid
          products={visibleProducts.map((product) => ({
            id: product.id,
            title: product.title,
            description: product.description,
            category: product.category,
            tags: product.tags,
            imageUrl: product.image_url,
            variants: product.variants.map((variant) => ({
              id: variant.id,
              title: variant.title,
              price: formatMinorAmount(variant.price_minor, variant.currency),
              optionValues: variant.option_values ?? {},
              inStock: variant.in_stock,
              availableQuantity: variant.available_quantity
            }))
          }))}
          onAddToCart={(variantId) => changeQuantity(variantId, 1)}
        /> : <div className="storefront-empty" role="status"><span>⌕</span><h3>No matching products</h3><p>Try a different product or variant name.</p></div>}
      </> : <div className="storefront-empty"><span>◇</span><h3>Products are being prepared</h3><p>This store has not published any in-stock products yet. Please check back soon.</p></div>;

      return <StorefrontSectionRenderer
        key={section.id}
        section={section}
        
        imageUrlForAsset={storefrontAssetUrl}
        featuredContent={featuredContent}
        featuredCountLabel={`${visibleProducts.length} of ${catalog.products.length} products`}
        optimizeImages
      />;
    }

    if (section.type === 'category_list') {
      return <StorefrontSectionRenderer
        key={section.id}
        section={section}
        
        imageUrlForAsset={storefrontAssetUrl}
        categories={categories}
        showCategories={theme.showCategories}
        activeCategory={activeCategory}
        onCategoryChange={setActiveCategory}
        optimizeImages
      />;
    }

    return <StorefrontSectionRenderer key={section.id} section={section}  imageUrlForAsset={storefrontAssetUrl} optimizeImages />;
  }

  return (
    <>
    <StorefrontVitals />
    {cartSwitchRequired && activeCartStore ? (
      <section className="surface-card notice-info" role="alertdialog" aria-labelledby="storefront-cart-switch-title" aria-describedby="storefront-cart-switch-description">
        <p className="eyebrow">ONE STORE PER CART</p>
        <h2 id="storefront-cart-switch-title">You already have a cart from another store.</h2>
        <p id="storefront-cart-switch-description">Your current cart belongs to {activeCartStore.store_name || `${activeCartStore.workspace_slug}/${activeCartStore.store_slug}`}. A checkout cannot combine products from different merchants. Return to that cart or clear it before shopping this store.</p>
        <div className="form-row">
          <a className="secondary-button" href={`/s/${encodeURIComponent(activeCartStore.workspace_slug)}/${encodeURIComponent(activeCartStore.store_slug)}`}>Return to your existing cart</a>
          <button type="button" className="primary-button" onClick={clearPreviousCartAndSwitch}>Clear previous cart and switch stores</button>
        </div>
      </section>
    ) : null}
    <StorefrontRenderer
      workspace={catalog.workspace}
      store={catalog.store}
      theme={theme}
      cartItemCount={cartLines.reduce((n, line) => n + line.quantity, 0)}
      renderSection={renderPublicSection}
      checkoutContent={
        <>
          <div className="storefront-section-heading">
            <div><p className="eyebrow">READY WHEN YOU ARE</p><h2>Your cart</h2></div>
            <span>{cartLines.length} lines</span>
          </div>

          {cartReviewNotice ? <div className="notice-info" role="status" aria-live="polite">
            <p>{cartReviewNotice}</p>
            {cartCatalogRefreshRequired ? <button type="button" className="secondary-button" onClick={() => window.location.reload()}>Refresh catalogue and prices</button>
              : cartPriceReviewRequired ? <button type="button" className="secondary-button" onClick={() => { setCartPriceReviewRequired(false); setCartReviewNotice(''); setIdempotencyKey(''); }}>I’ve reviewed the updated cart</button> : null}
          </div> : null}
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
              {couponApplied ? <div className="storefront-total storefront-discount"><span>Coupon discount</span><strong>−{formatMinorAmount(couponDiscountMinor, catalog.workspace.currency)}</strong></div> : null}
              <div className="storefront-total"><span>Delivery</span><strong>{selectedShippingOption ? formatMinorAmount(deliveryFeeMinor, 'NGN') : 'Get a live quote below'}</strong></div>
              {selectedShippingOption?.delivery_eta ? <p className="storefront-field-hint">Estimated delivery: {selectedShippingOption.delivery_eta}</p> : null}
              {selectedShippingOption && shippingQuoteExpiresAt ? <p className="storefront-field-hint" role="status">Courier quote valid until {new Date(shippingQuoteExpiresAt).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' })}.</p> : null}
              <div className="storefront-total storefront-grand-total"><span>Total</span><strong>{formatMinorAmount(orderTotalMinor, catalog.workspace.currency)}</strong></div>
            </div>
          ) : (
            <div className="storefront-cart-empty"><span>＋</span><p>Your cart is empty.</p><small>Add a product to begin checkout.</small></div>
          )}

          <form className="storefront-form" onSubmit={submitCheckout}>
            <section className="storefront-coupon" aria-label="Discount code">
              <h3>Discount code</h3>
              <div className="storefront-coupon-row">
                <label htmlFor="storefront-coupon-code">Coupon code</label>
                <input id="storefront-coupon-code" value={couponCode}
                  onChange={(event) => {
                    setCouponCode(event.target.value.toUpperCase().slice(0,32));
                    setCouponApplied(false);
                    setCouponDiscountMinor(0);
                    setCouponMessage('');
                    setIdempotencyKey('');
                  }}
                  maxLength={32} autoComplete="off" placeholder="Enter coupon code" />
                <button type="button" className="secondary-button" onClick={applyCoupon}
                  disabled={!couponCode.trim() || !cartLines.length || validatingCoupon || submitting}>
                  {validatingCoupon ? 'Checking…' : couponApplied ? 'Recheck code' : 'Apply code'}
                </button>
              </div>
              {couponMessage ? <p className="storefront-field-hint" role="status" aria-live="polite">{couponMessage}</p> : null}
            </section>
            <section className="storefront-coupon" aria-label="Referral code">
              <h3>Referral code (optional)</h3>
              <label htmlFor="storefront-referral-code">Code from a friend or creator</label>
              <input id="storefront-referral-code" value={referralCode}
                onChange={(event)=>setReferralCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,16))}
                maxLength={16} autoComplete="off" placeholder="Enter referral code"/>
              <p className="storefront-field-hint">Referral rewards are subject to the store&apos;s programme terms and order delivery/return checks.</p>
            </section>
            <label className="storefront-sms-consent">
              <input
                type="checkbox"
                checked={transactionalSmsOptIn}
                onChange={(event) => setTransactionalSmsOptIn(event.target.checked)}
                disabled={submitting}
              />
              <span>
                Send me order and delivery updates by SMS. This is optional and is not marketing.
              </span>
            </label>
            <h3>Delivery contact</h3>
            <label>Your name<input value={customerName} onChange={(event) => { setCustomerName(event.target.value); invalidateShippingQuote(); if (growthCartSessionId) cancelSavedCartRecovery(); }} required minLength={2} maxLength={120} autoComplete="name" placeholder="Full name" /></label>
            <label>Email address<input value={customerEmail} onChange={(event) => { setCustomerEmail(event.target.value); invalidateShippingQuote(); if (growthCartSessionId) cancelSavedCartRecovery(); }} required type="email" maxLength={254} autoComplete="email" placeholder="you@example.com" /></label>
            <label>Phone number<input value={customerPhone} onChange={(event) => { setCustomerPhone(event.target.value); invalidateShippingQuote(); if (growthCartSessionId) cancelSavedCartRecovery(); }} required minLength={7} maxLength={40} type="tel" autoComplete="tel" placeholder="0801 234 5678 or +234 801 234 5678" /></label>
            <p className="storefront-field-hint">Use a Nigerian number your delivery courier can reach.</p>
            <section className="storefront-recovery-consent" aria-label="Save cart and reminder preferences">
              <h3>Save this cart for later</h3>
              <p className="storefront-field-hint">Optional. Choose how the store may remind you about this saved cart. This is separate from order updates.</p>
              <label><input type="checkbox" checked={marketingEmailOptIn} onChange={(event)=>{ if(growthCartSessionId)cancelSavedCartRecovery(); setMarketingEmailOptIn(event.target.checked); }} disabled={savingCart||submitting}/> Email reminder</label>
              <label><input type="checkbox" checked={marketingSmsOptIn} onChange={(event)=>{ if(growthCartSessionId)cancelSavedCartRecovery(); setMarketingSmsOptIn(event.target.checked); }} disabled={savingCart||submitting}/> SMS reminder</label>
              <button type="button" className="secondary-button full-width" onClick={saveCartForRecovery} disabled={savingCart||submitting||!cartLines.length}>
                {savingCart?'Saving cart…':'Save cart and request reminder'}
              </button>
              {cartRecoveryMessage?<p className="storefront-field-hint" role="status" aria-live="polite">{cartRecoveryMessage}</p>:null}
            </section>
            <h3>Delivery address</h3>
            <label>Street address<input value={addressLine1} onChange={(event) => changeDeliveryAddress(setAddressLine1, event.target.value)} required minLength={5} maxLength={180} autoComplete="address-line1" placeholder="House number and street" /></label>
            <label>Apartment, suite or landmark (optional)<input value={addressLine2} onChange={(event) => changeDeliveryAddress(setAddressLine2, event.target.value)} maxLength={120} autoComplete="address-line2" placeholder="Nearby landmark or unit" /></label>
            <div className="form-row">
              <label>City / LGA<input value={deliveryCity} onChange={(event) => changeDeliveryAddress(setDeliveryCity, event.target.value)} required minLength={2} maxLength={80} autoComplete="address-level2" placeholder="City or local government area" /></label>
              <label>Delivery state
                <select value={deliveryRegion} onChange={(event) => changeDeliveryAddress(setDeliveryRegion, event.target.value)} required autoComplete="address-level1">
                  <option value="">Select a state</option>
                  {NIGERIAN_STATES.map(([code, label]) => <option value={code} key={code}>{label}</option>)}
                </select>
              </label>
            </div>
            <label>Postal code (optional)<input value={postalCode} onChange={(event) => changeDeliveryAddress(setPostalCode, event.target.value)} maxLength={16} autoComplete="postal-code" placeholder="Postal code" /></label>
            <label>Country<select value="NG" disabled><option value="NG">Nigeria</option></select></label>
            <div className="storefront-location-assist">
              <button type="button" className="secondary-button full-width" onClick={captureDeliveryLocation} disabled={capturingLocation || submitting || quotingDelivery}>
                {capturingLocation ? 'Getting your location…' : deliveryLocation ? 'Refresh shared location' : 'Use my current location (optional)'}
              </button>
              <p className="storefront-field-hint">Optional, one-time location sharing helps the courier match your typed address. Your browser asks permission only when you tap. Coordinates are sent to Shipbubble for this quote, not saved as a movement history. GPS is not proof of identity.</p>
              {locationMessage ? <p className="storefront-field-hint" role="status" aria-live="polite">{locationMessage}</p> : null}
            </div>
            <button type="button" className="secondary-button full-width" onClick={fetchDeliveryQuotes} disabled={!cartLines.length || cartPriceReviewRequired || cartCatalogRefreshRequired || quotingDelivery || submitting || !deliveryRegion}>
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
            <button className="primary-button full-width" type="submit" disabled={!cartLines.length || cartPriceReviewRequired || cartCatalogRefreshRequired || !quoteIsFresh || !selectedShippingOption || submitting || quotingDelivery}>
              {submitting ? 'Preparing secure checkout…' : shippingQuoteId && selectedShippingOption ? 'Pay ' + formatMinorAmount(orderTotalMinor, 'NGN') : 'Select a live courier quote first'}
            </button>
            <p className="storefront-privacy">Your payment is handled by the selected payment provider. This store never receives your card details.</p>
          </form>
        </>
      }
    />
    </>
  );
}
