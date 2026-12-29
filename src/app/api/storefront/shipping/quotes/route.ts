import { createHmac } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createCommercePaymentService } from '@/lib/payments/service';
import { createShipbubbleClient, mapShipbubbleRateAmounts } from '@/lib/logistics/shipbubble';
import { createCartFingerprint, createDeliveryDestinationFingerprint } from '@/lib/logistics/fingerprints';
import { normalizeDeliveryLocation } from '@/lib/logistics/location';
import { NIGERIAN_STATES } from '@/lib/nigeria-states';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type QuoteRequest = {
  workspace_slug?: unknown;
  store_slug?: unknown;
  customer?: { name?: unknown; email?: unknown; phone?: unknown };
  delivery_address?: {
    address_line1?: unknown;
    address_line2?: unknown;
    city?: unknown;
    region?: unknown;
    postal_code?: unknown;
    country_code?: unknown;
  };
  delivery_location?: unknown;
  items?: unknown;
};

type CartLine = { variant_id: string; quantity: number; expected_price_minor: number };
type Address = {
  recipient_name: string;
  phone: string;
  address_line1: string;
  address_line2: string | null;
  city: string;
  region: string;
  postal_code: string | null;
  country_code: 'NG';
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSlug(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function localParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function pickupDateInLagos() {
  const parts = localParts(new Date());
  const day = Number(parts.day);
  const month = Number(parts.month);
  const year = Number(parts.year);
  const afterCutoff = Number(parts.hour) >= 18;
  const next = new Date(Date.UTC(year, month - 1, day + (afterCutoff ? 1 : 0)));
  return next.toISOString().slice(0, 10);
}

function addressText(address: Address) {
  return [
    address.address_line1,
    address.address_line2,
    address.city,
    address.region,
    'Nigeria'
  ].filter(Boolean).join(', ');
}

function originAddressText(origin: {
  address_line1: string;
  address_line2: string | null;
  city: string;
  region: string;
}) {
  return [origin.address_line1, origin.address_line2, origin.city, origin.region, 'Nigeria']
    .filter(Boolean)
    .join(', ');
}

export async function POST(request: Request) {
  const serviceSecret = process.env.COMMERCE_SUPABASE_SECRET_KEY;
  if (!serviceSecret) {
    return NextResponse.json({ error: 'Shipping quotes are temporarily unavailable.' }, { status: 503 });
  }

  let body: QuoteRequest;
  try {
    body = await request.json() as QuoteRequest;
  } catch {
    return NextResponse.json({ error: 'Invalid delivery quote request.' }, { status: 400 });
  }

  if (!body || !isSlug(body.workspace_slug) || !isSlug(body.store_slug)
    || !isRecord(body.customer) || !isRecord(body.delivery_address)
    || !Array.isArray(body.items) || body.items.length < 1 || body.items.length > 20) {
    return NextResponse.json({ error: 'Add valid customer, address and cart details.' }, { status: 400 });
  }

  const name = typeof body.customer.name === 'string' ? body.customer.name.trim() : '';
  const email = typeof body.customer.email === 'string' ? body.customer.email.trim().toLowerCase() : '';
  const phone = typeof body.customer.phone === 'string' ? body.customer.phone.trim() : '';
  const phoneDigits = phone.replace(/\\D/g, '');
  const raw = body.delivery_address;
  const countryCode = typeof raw.country_code === 'string' ? raw.country_code.trim().toUpperCase() : '';
  const address: Address = {
    recipient_name: name,
    phone,
    address_line1: typeof raw.address_line1 === 'string' ? raw.address_line1.trim() : '',
    address_line2: typeof raw.address_line2 === 'string' ? raw.address_line2.trim() : null,
    city: typeof raw.city === 'string' ? raw.city.trim() : '',
    region: typeof raw.region === 'string' ? raw.region.trim().toUpperCase().replace(/\s+/g, ' ') : '',
    postal_code: typeof raw.postal_code === 'string' ? raw.postal_code.trim() : null,
    country_code: 'NG'
  };

  if (countryCode !== 'NG'
    || name.length < 2 || name.length > 120 || email.length < 5 || email.length > 254
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || !/^[+()\\d\\s-]{7,24}$/.test(phone) || phoneDigits.length < 10 || phoneDigits.length > 15
    || address.address_line1.length < 5 || address.address_line1.length > 180
    || /[\u0000-\u001f\u007f]/.test(address.address_line1)
    || (address.address_line2 !== null && (address.address_line2.length > 120 || /[\u0000-\u001f\u007f]/.test(address.address_line2)))
    || address.city.length < 2 || address.city.length > 80
    || /[\u0000-\u001f\u007f]/.test(address.city)
    || !NIGERIAN_STATES.some(([code]) => code === address.region)
    || (address.postal_code !== null && (address.postal_code.length > 16 || (address.postal_code !== '' && !/^[A-Za-z0-9 -]+$/.test(address.postal_code))))) {
    return NextResponse.json({ error: 'Enter a valid Nigerian delivery address, including a recognised state or FCT.' }, { status: 400 });
  }

  let deliveryLocation: ReturnType<typeof normalizeDeliveryLocation> = null;
  try {
    deliveryLocation = normalizeDeliveryLocation(body.delivery_location);
  } catch {
    return NextResponse.json({ error: 'The shared location is invalid or not precise enough. You can continue with the typed address.' }, { status: 400 });
  }

  const items: CartLine[] = [];
  const seen = new Set<string>();
  for (const value of body.items) {
    if (!isRecord(value) || !isUuid(value.variant_id)
      || !Number.isInteger(value.quantity) || Number(value.quantity) < 1 || Number(value.quantity) > 100
      || !Number.isSafeInteger(value.expected_price_minor) || Number(value.expected_price_minor) < 0
      || seen.has(value.variant_id.toLowerCase())) {
      return NextResponse.json({ error: 'One or more cart items are invalid.' }, { status: 400 });
    }
    seen.add(value.variant_id.toLowerCase());
    items.push({ variant_id: value.variant_id.toLowerCase(), quantity: Number(value.quantity), expected_price_minor: Number(value.expected_price_minor) });
  }

  try {
    const supabase = createCommercePaymentService();
    const clientIp = request.headers.get('x-real-ip')
      ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      ?? 'unknown';
    const rateLimitKey = createHmac('sha256', serviceSecret).update('shipping-quote:' + clientIp).digest('hex');
    const { data: rateAllowed, error: rateError } = await supabase.rpc('consume_commerce_shipping_quote_rate_limit', {
      p_rate_limit_key: rateLimitKey
    });
    if (rateError) {
      return NextResponse.json({ error: 'Shipping quotes are temporarily unavailable.' }, { status: 503 });
    }
    if (rateAllowed !== true) {
      return NextResponse.json({ error: 'Too many delivery quote attempts. Try again later.' }, { status: 429 });
    }

    const { data: workspace, error: workspaceError } = await supabase
      .from('commerce_workspaces')
      .select('id,slug,default_currency')
      .eq('slug', body.workspace_slug)
      .maybeSingle();
    if (workspaceError || !workspace) return NextResponse.json({ error: 'Store not found.' }, { status: 404 });

    const { data: store, error: storeError } = await supabase
      .from('commerce_stores')
      .select('id,workspace_id,name,slug,status')
      .eq('workspace_id', workspace.id)
      .eq('slug', body.store_slug)
      .eq('status', 'active')
      .maybeSingle();
    if (storeError || !store || workspace.default_currency !== 'NGN') {
      return NextResponse.json({ error: 'This store is not available for Nigerian courier checkout.' }, { status: 404 });
    }

    const variantIds = items.map((item) => item.variant_id);
    const { data: resellerVariants, error: variantError } = await supabase
      .from('commerce_product_variants')
      .select('id,workspace_id,product_id,title,price_minor,currency,shipping_weight_kg')
      .eq('workspace_id', workspace.id)
      .in('id', variantIds);
    if (variantError || !resellerVariants || resellerVariants.length !== variantIds.length) {
      return NextResponse.json({ error: 'One or more cart products are no longer available.' }, { status: 409 });
    }
    if (resellerVariants.some((variant) => variant.currency !== 'NGN')) {
      return NextResponse.json({ error: 'Live courier checkout currently supports NGN products only.' }, { status: 422 });
    }
    const resellerVariantById = new Map(resellerVariants.map((variant) => [variant.id, variant]));
    if (items.some((item) => Number(resellerVariantById.get(item.variant_id)?.price_minor) !== item.expected_price_minor)) {
      return NextResponse.json({ error: 'A product price changed. Review the current cart prices and request a fresh delivery quote.' }, { status: 409 });
    }

    const { data: imports, error: importError } = await supabase
      .from('commerce_dropship_imports')
      .select('reseller_variant_id,supplier_workspace_id,supplier_variant_id')
      .eq('reseller_workspace_id', workspace.id)
      .in('reseller_variant_id', variantIds);
    if (importError) return NextResponse.json({ error: 'We could not resolve the dispatch origin.' }, { status: 503 });

    const importByVariant = new Map((imports ?? []).map((entry) => [entry.reseller_variant_id, entry]));
    const originWorkspaces = new Set(variantIds.map((variantId) =>
      importByVariant.get(variantId)?.supplier_workspace_id ?? workspace.id
    ));
    if (originWorkspaces.size !== 1) {
      return NextResponse.json({
        error: 'This cart contains products shipping from different warehouses. Place those products in separate orders.'
      }, { status: 422 });
    }
    const originWorkspaceId = [...originWorkspaces][0] as string;
    const dropshipOrder = originWorkspaceId !== workspace.id;

    const sourceVariantIds = items.map((item) => importByVariant.get(item.variant_id)?.supplier_variant_id ?? item.variant_id);
    const { data: sourceVariants, error: sourceVariantError } = await supabase
      .from('commerce_product_variants')
      .select('id,workspace_id,product_id,title,shipping_weight_kg')
      .eq('workspace_id', originWorkspaceId)
      .in('id', sourceVariantIds);
    if (sourceVariantError || !sourceVariants || sourceVariants.length !== sourceVariantIds.length) {
      return NextResponse.json({ error: 'Supplier product data could not be loaded.' }, { status: 409 });
    }
    const sourceById = new Map(sourceVariants.map((variant) => [variant.id, variant]));
    const productIds = [...new Set(sourceVariants.map((variant) => variant.product_id))];
    const { data: sourceProducts, error: productError } = await supabase
      .from('commerce_products')
      .select('id,title,description,status')
      .eq('workspace_id', originWorkspaceId)
      .eq('status', 'active')
      .in('id', productIds);
    if (productError || !sourceProducts || sourceProducts.length !== productIds.length) {
      return NextResponse.json({ error: 'Some products are no longer available for shipping.' }, { status: 409 });
    }
    const productById = new Map(sourceProducts.map((product) => [product.id, product]));

    let originQuery = supabase
      .from('commerce_shipping_origins')
      .select('id,workspace_id,store_id,contact_name,phone,email,address_line1,address_line2,city,region,provider_address_code,package_category_id,package_length_cm,package_width_cm,package_height_cm')
      .eq('workspace_id', originWorkspaceId)
      .eq('is_active', true);
    originQuery = dropshipOrder ? originQuery.is('store_id', null) : originQuery.eq('store_id', store.id);
    const { data: origin, error: originError } = await originQuery.maybeSingle();
    let selectedOrigin = origin;
    if (!selectedOrigin && !dropshipOrder) {
      const fallback = await supabase.from('commerce_shipping_origins')
        .select('id,workspace_id,store_id,contact_name,phone,email,address_line1,address_line2,city,region,provider_address_code,package_category_id,package_length_cm,package_width_cm,package_height_cm')
        .eq('workspace_id', originWorkspaceId).eq('is_active', true).is('store_id', null).maybeSingle();
      selectedOrigin = fallback.data;
      if (fallback.error) return NextResponse.json({ error: 'Dispatch settings could not be loaded.' }, { status: 503 });
    }
    if (originError) return NextResponse.json({ error: 'Dispatch settings could not be loaded.' }, { status: 503 });
    if (!selectedOrigin) {
      return NextResponse.json({ error: dropshipOrder
        ? 'The supplier has not configured a dispatch address yet.'
        : 'This store has not configured a pickup address yet.' }, { status: 422 });
    }

    const packages = [];
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      const resellerVariant = resellerVariants.find((variant) => variant.id === item.variant_id);
      const sourceVariantId = sourceVariantIds[index];
      const sourceVariant = sourceById.get(sourceVariantId);
      const sourceProduct = sourceVariant ? productById.get(sourceVariant.product_id) : null;
      const weight = Number(sourceVariant?.shipping_weight_kg ?? resellerVariant?.shipping_weight_kg ?? 0);
      if (!sourceVariant || !sourceProduct || !Number.isFinite(weight) || weight <= 0) {
        return NextResponse.json({ error: 'Add a shipping weight to every product before requesting courier rates.' }, { status: 422 });
      }
      packages.push({
        name: sourceProduct.title.slice(0, 120),
        description: String(sourceProduct.description ?? sourceProduct.title).slice(0, 250),
        unit_weight_kg: weight,
        unit_amount_naira: Number(resellerVariant?.price_minor ?? 0) / 100,
        quantity: item.quantity
      });
    }

    const courier = createShipbubbleClient();
    let senderAddressCode = selectedOrigin.provider_address_code as number | null;
    if (!senderAddressCode) {
      const sender = await courier.validateAddress({
        name: selectedOrigin.contact_name,
        email: selectedOrigin.email,
        phone: selectedOrigin.phone,
        address: originAddressText(selectedOrigin)
      });
      senderAddressCode = sender.address_code;
      const { error: saveAddressError } = await supabase
        .from('commerce_shipping_origins')
        .update({ provider_address_code: senderAddressCode, provider_address_validated_at: new Date().toISOString() })
        .eq('id', selectedOrigin.id)
        .eq('workspace_id', originWorkspaceId);
      if (saveAddressError) return NextResponse.json({ error: 'Dispatch address could not be saved. Try again.' }, { status: 503 });
    }

    const receiver = await courier.validateAddress({
      name,
      email,
      phone,
      address: addressText(address),
      ...(deliveryLocation ? { latitude: deliveryLocation.latitude, longitude: deliveryLocation.longitude } : {})
    });
    const rates = await courier.fetchRates({
      sender_address_code: Number(senderAddressCode),
      receiver_address_code: receiver.address_code,
      pickup_date: pickupDateInLagos(),
      category_id: Number(selectedOrigin.package_category_id),
      package_items: packages,
      package_dimension_cm: {
        length: Number(selectedOrigin.package_length_cm),
        width: Number(selectedOrigin.package_width_cm),
        height: Number(selectedOrigin.package_height_cm)
      },
      service_type: 'pickup'
    });
    const options = rates.couriers.flatMap((rate) => {
      if (!rate.courier_id || !rate.service_code || !['pickup','dropoff'].includes(rate.service_type)) return [];
      try {
        const amounts = mapShipbubbleRateAmounts(rate);
        return [{
          courier_id: String(rate.courier_id),
          courier_name: rate.courier_name,
          service_code: rate.service_code,
          service_type: rate.service_type,
          currency: 'NGN',
          customer_price_minor: amounts.customerPriceMinor,
          provider_cost_minor: amounts.providerChargeMinor,
          delivery_eta: rate.delivery_eta ?? null,
          pickup_eta: rate.pickup_eta ?? null
        }];
      } catch {
        return [];
      }
    });
    if (!options.length) {
      return NextResponse.json({ error: 'No Nigerian courier services are available for this delivery address and package.' }, { status: 422 });
    }

    const cartFingerprint = createCartFingerprint(items);
    const destinationFingerprint = createDeliveryDestinationFingerprint(address, deliveryLocation);
    const { data: quote, error: quoteError } = await supabase.from('commerce_shipping_quotes').insert({
      workspace_id: workspace.id,
      store_id: store.id,
      origin_workspace_id: originWorkspaceId,
      origin_id: selectedOrigin.id,
      provider: 'shipbubble',
      provider_request_token: rates.request_token,
      sender_address_code: senderAddressCode,
      receiver_address_code: receiver.address_code,
      courier_options: options,
      package_snapshot: {
        service_date: pickupDateInLagos(),
        category_id: selectedOrigin.package_category_id,
        dimensions_cm: {
          length: selectedOrigin.package_length_cm,
          width: selectedOrigin.package_width_cm,
          height: selectedOrigin.package_height_cm
        },
        item_count: items.length,
        dropship_origin: dropshipOrder
      },
      cart_fingerprint: cartFingerprint,
      destination_fingerprint: destinationFingerprint,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      provider_token_expires_at: new Date(Date.now() + 6 * 24 * 60 * 60 * 1000).toISOString()
    }).select('id,expires_at').single();
    if (quoteError || !quote) return NextResponse.json({ error: 'Courier rates were returned but could not be saved. Retry the quote.' }, { status: 503 });

    return NextResponse.json({
      quote_id: quote.id,
      expires_at: quote.expires_at,
      origin_type: dropshipOrder ? 'supplier' : 'merchant',
      courier_options: options
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('API key is not configured')) {
      return NextResponse.json({ error: 'The store courier integration is not configured yet.' }, { status: 503 });
    }
    return NextResponse.json({ error: 'We could not retrieve live delivery rates. Please try again.' }, { status: 502 });
  }
}
