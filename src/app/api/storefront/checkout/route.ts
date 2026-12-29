import { createHmac } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createCommercePaymentService } from '@/lib/payments/service';
import { getConfiguredPaymentProviderSecret } from '@/lib/payments/config';
import { isCommercePaymentWorkerEnabled } from '@/lib/payments/config';
import { createCommerceProviderReference } from '@/lib/payments/references';
import { createCartFingerprint, createDeliveryDestinationFingerprint } from '@/lib/logistics/fingerprints';
import { normalizeDeliveryLocation } from '@/lib/logistics/location';
import { NIGERIAN_STATES } from '@/lib/nigeria-states';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type GuestOrderResult = {
  existing: boolean;
  error?: string;
  order_id?: string;
  order_number?: string;
  public_token?: string;
  payment_attempt_id?: string;
  provider_reference?: string;
  amount_minor?: number;
  currency?: string;
  delivery_fee_minor?: number;
  shipping_quote_id?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validSlug(value: unknown): value is string {
  return typeof value === 'string'
    && value.length <= 80
    && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function validUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function statusUrl(origin: string, token: string) {
  return new URL('/order-status/' + encodeURIComponent(token), origin).toString();
}

export async function POST(request: Request) {
  if (!isCommercePaymentWorkerEnabled()) {
    return NextResponse.json({ error: 'Online payments are not enabled until the payment worker is verified.' }, { status: 503 });
  }

  const serviceSecret = process.env.COMMERCE_SUPABASE_SECRET_KEY;
  const publicUrl = process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY;

  // Fail before creating any order or reserving stock if checkout cannot be verified.
  if (!serviceSecret || !publicUrl || !publishableKey) {
    return NextResponse.json(
      { error: 'Online checkout is not configured yet.' },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid checkout request.' }, { status: 400 });
  }

  if (!isRecord(body) || !isRecord(body.customer) || !isRecord(body.delivery_address)) {
    return NextResponse.json({ error: 'Invalid checkout request.' }, { status: 400 });
  }

  let deliveryLocation: ReturnType<typeof normalizeDeliveryLocation> = null;
  try {
    deliveryLocation = normalizeDeliveryLocation(body.delivery_location);
  } catch {
    return NextResponse.json({ error: 'The shared location is invalid or not precise enough. Request a fresh courier quote or continue without location sharing.' }, { status: 400 });
  }

  const provider = body.provider === 'flutterwave' ? 'flutterwave' : body.provider === 'paystack' ? 'paystack' : null;
  if (!provider) {
    return NextResponse.json({ error: 'Choose a supported payment provider.' }, { status: 400 });
  }

  const providerEnvironment = process.env.COMMERCE_PAYMENT_ENVIRONMENT;
  if (providerEnvironment !== 'sandbox' && providerEnvironment !== 'production') {
    return NextResponse.json({ error: 'Online payment mode is not configured for this environment.' }, { status: 503 });
  }

  const gatewaySecret = getConfiguredPaymentProviderSecret(provider);
  if (!gatewaySecret) {
    return NextResponse.json(
      { error: provider === 'paystack' ? 'Paystack checkout is not configured yet.' : 'Flutterwave checkout is not configured yet.' },
      { status: 503 }
    );
  }

  const workspaceSlug = body.workspace_slug;
  const storeSlug = body.store_slug;
  const customerName = typeof body.customer.name === 'string' ? body.customer.name.trim() : '';
  const customerEmail = typeof body.customer.email === 'string' ? body.customer.email.trim().toLowerCase() : '';
  const customerPhone = typeof body.customer.phone === 'string' ? body.customer.phone.trim() : '';
  const items = body.items;
  const idempotencyKey = body.idempotency_key;
  const couponCode = typeof body.coupon_code === 'string' && body.coupon_code.trim()
    ? body.coupon_code.trim().toUpperCase() : null;
  const attributionToken = typeof body.attribution_token === 'string'
    && /^[a-f0-9]{48}$/.test(body.attribution_token) ? body.attribution_token : null;
  const growthVisitorId = typeof body.growth_visitor_id === 'string' && validUuid(body.growth_visitor_id)
    ? body.growth_visitor_id : null;
  const transactionalSmsOptIn = body.transactional_sms_opt_in === true;
  const referralCode = typeof body.referral_code === 'string' && body.referral_code.trim()
    ? body.referral_code.trim().toUpperCase() : null;
  const growthCartSessionId = typeof body.growth_cart_session_id === 'string' && validUuid(body.growth_cart_session_id)
    ? body.growth_cart_session_id : null;
  const shippingQuoteId = body.shipping_quote_id;
  const selectedCourierId = body.selected_courier_id;
  const selectedServiceCode = body.selected_service_code;
  const rawAddress = body.delivery_address;
  const countryIsNigeria = typeof rawAddress.country_code === 'string'
    && rawAddress.country_code.trim().toUpperCase() === 'NG';
  const customerPhoneDigits = customerPhone.replace(/\\D/g, '');
  const deliveryAddress = {
    recipient_name: customerName,
    phone: customerPhone,
    address_line1: typeof rawAddress.address_line1 === 'string' ? rawAddress.address_line1.trim() : '',
    address_line2: typeof rawAddress.address_line2 === 'string' ? rawAddress.address_line2.trim() : null,
    city: typeof rawAddress.city === 'string' ? rawAddress.city.trim() : '',
    region: typeof rawAddress.region === 'string' ? rawAddress.region.trim().toUpperCase().replace(/\s+/g, ' ') : '',
    postal_code: typeof rawAddress.postal_code === 'string' ? rawAddress.postal_code.trim() : null,
    // The raw field is validated below; the fingerprint helper accepts NG only.
    country_code: 'NG' as const
  };

  if (!validSlug(workspaceSlug) || !validSlug(storeSlug)
    || customerName.length < 2 || customerName.length > 120
    || customerEmail.length < 5 || customerEmail.length > 254
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)
    || !/^[+()\\d\\s-]{7,24}$/.test(customerPhone) || customerPhoneDigits.length < 10 || customerPhoneDigits.length > 15
    || typeof idempotencyKey !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(idempotencyKey)
    || !validUuid(shippingQuoteId)
    || typeof selectedCourierId !== 'string' || selectedCourierId.length < 1 || selectedCourierId.length > 100
    || typeof selectedServiceCode !== 'string' || selectedServiceCode.length < 1 || selectedServiceCode.length > 100
    || deliveryAddress.address_line1.length < 5 || deliveryAddress.address_line1.length > 180
    || (deliveryAddress.address_line2 !== null && deliveryAddress.address_line2.length > 120)
    || deliveryAddress.city.length < 2 || deliveryAddress.city.length > 80
    || !NIGERIAN_STATES.some(([code]) => code === deliveryAddress.region)
    || /[\u0000-\u001f\u007f]/.test(deliveryAddress.address_line1)
    || (deliveryAddress.address_line2 !== null && /[\u0000-\u001f\u007f]/.test(deliveryAddress.address_line2))
    || /[\u0000-\u001f\u007f]/.test(deliveryAddress.city)
    || (deliveryAddress.postal_code !== null && (deliveryAddress.postal_code.length > 16 || (deliveryAddress.postal_code !== '' && !/^[A-Za-z0-9 -]+$/.test(deliveryAddress.postal_code))))
    || !countryIsNigeria
    || (couponCode !== null && !/^[A-Z0-9_-]{3,32}$/.test(couponCode))
    || (body.coupon_code !== undefined && body.coupon_code !== null && body.coupon_code !== '' && couponCode === null)
    || (body.transactional_sms_opt_in !== undefined && typeof body.transactional_sms_opt_in !== 'boolean')
    || (referralCode !== null && !/^[A-Z0-9]{6,16}$/.test(referralCode))
    || (body.referral_code !== undefined && body.referral_code !== null && body.referral_code !== '' && referralCode === null)
    || (body.growth_cart_session_id !== undefined && body.growth_cart_session_id !== null && !validUuid(body.growth_cart_session_id))
    || (body.growth_visitor_id !== undefined && body.growth_visitor_id !== null && !validUuid(body.growth_visitor_id))
    || !Array.isArray(items) || items.length < 1 || items.length > 20) {
    return NextResponse.json({ error: 'Check your contact details, delivery address and cart items.' }, { status: 400 });
  }

  const validatedItems: Array<{ variant_id: string; quantity: number; expected_price_minor: number }> = [];
  for (const item of items) {
    if (!isRecord(item) || !validUuid(item.variant_id)
      || !Number.isInteger(item.quantity) || Number(item.quantity) < 1 || Number(item.quantity) > 100
      || !Number.isSafeInteger(item.expected_price_minor) || Number(item.expected_price_minor) < 0) {
      return NextResponse.json({ error: 'One or more cart items are invalid.' }, { status: 400 });
    }
    validatedItems.push({ variant_id: item.variant_id, quantity: Number(item.quantity), expected_price_minor: Number(item.expected_price_minor) });
  }

  const forwardedIp = request.headers.get('x-real-ip')
    ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    ?? 'unknown';
  const rateLimitKey = createHmac('sha256', serviceSecret).update(forwardedIp).digest('hex');
  const paymentReference = createCommerceProviderReference();
  const origin = new URL(request.url).origin;

  try {
    const supabase = createCommercePaymentService();
    const cartFingerprint = createCartFingerprint(validatedItems);
    const destinationFingerprint = createDeliveryDestinationFingerprint(deliveryAddress, deliveryLocation);
    let couponReserved = false;
    const releaseCouponReservation = async () => {
      if (!couponCode || !couponReserved) return;
      await supabase.rpc('release_commerce_coupon_reservation', { p_idempotency_key: idempotencyKey });
    };

    if (couponCode) {
      const { data: reservation, error: reservationError } = await supabase.rpc('reserve_commerce_coupon', {
        p_workspace_slug: workspaceSlug,
        p_store_slug: storeSlug,
        p_code: couponCode,
        p_items: validatedItems,
        p_idempotency_key: idempotencyKey
      });
      if (reservationError || !reservation || reservation.valid !== true) {
        return NextResponse.json(
          { error: 'This coupon is invalid, expired, fully used or not eligible for this cart.' },
          { status: 422 }
        );
      }
      couponReserved = true;
    }

    const { data, error } = await supabase.rpc('create_guest_commerce_order_with_shipping_quote_v2', {
      p_workspace_slug: workspaceSlug,
      p_store_slug: storeSlug,
      p_customer_name: customerName,
      p_customer_email: customerEmail,
      p_customer_phone: customerPhone,
      p_items: validatedItems,
      p_idempotency_key: idempotencyKey,
      p_rate_limit_key: rateLimitKey,
      p_payment_provider: provider,
      p_payment_reference: paymentReference,
      p_shipping_quote_id: shippingQuoteId,
      p_cart_fingerprint: cartFingerprint,
      p_destination_fingerprint: destinationFingerprint,
      p_selected_courier_id: selectedCourierId,
      p_selected_service_code: selectedServiceCode,
      p_provider_environment: providerEnvironment
    });

    if (error) {
      await releaseCouponReservation();
      if (error.code === '23514') {
        return NextResponse.json({ error: 'Some items are no longer available. Update your cart and try again.' }, { status: 409 });
      }
      if (error.code === 'P0001' && (error.message ?? '').includes('price_changed')) {
        return NextResponse.json({ error: 'A product price changed. Review your cart and request a fresh delivery quote.' }, { status: 409 });
      }
      if (error.code === 'P0002') {
        return NextResponse.json({ error: 'This storefront is not accepting orders right now.' }, { status: 404 });
      }
      if (error.code === '22023') {
        return NextResponse.json({ error: 'Check your cart and customer details.' }, { status: 400 });
      }
      return NextResponse.json({ error: 'We could not create this order. Please try again.' }, { status: 503 });
    }

    const order = data as GuestOrderResult | null;
    if (!order) {
      await releaseCouponReservation();
      return NextResponse.json({ error: 'We could not confirm the order.' }, { status: 503 });
    }
    if (order.error === 'rate_limited') {
      await releaseCouponReservation();
      return NextResponse.json({ error: 'Too many checkout attempts. Try again in a few minutes.' }, { status: 429 });
    }
    if (order.error === 'payment_environment_mismatch') {
      await releaseCouponReservation();
      return NextResponse.json(
        { error: 'This order was started in another payment environment. Continue from its original checkout link or contact the seller.' },
        { status: 409 }
      );
    }
    if (order.error === 'price_changed') {
      await releaseCouponReservation();
      return NextResponse.json(
        { error: 'A product price or availability changed. Refresh the catalogue and review your cart before continuing.' },
        { status: 409 }
      );
    }
    if (order.error === 'shipping_quote_unavailable' || order.error === 'shipping_quote_already_used'
      || order.error === 'shipping_quote_expired_or_changed' || order.error === 'shipping_courier_invalid'
      || order.error === 'shipping_quote_mismatch') {
      await releaseCouponReservation();
      return NextResponse.json(
        { error: 'Your delivery quote expired or changed. Request fresh courier rates and try again.' },
        { status: 409 }
      );
    }
    if (!order.order_id || !order.public_token || !order.payment_attempt_id) {
      await releaseCouponReservation();
      return NextResponse.json({ error: 'We could not confirm the order.' }, { status: 503 });
    }

    const orderStatusUrl = statusUrl(origin, order.public_token);

    // Attach the immutable delivery snapshot before initializing a gateway charge.
    // On idempotent replays the RPC reuses the existing address instead of rewriting it.
    const { data: addressSaved, error: addressError } = await supabase.rpc('attach_guest_commerce_delivery_address', {
      p_order_id: order.order_id,
      p_public_token: order.public_token,
      p_address: deliveryAddress
    });

    if (addressError || addressSaved !== true) {
      return NextResponse.json(
        { pending: true, order_number: order.order_number, status_url: orderStatusUrl },
        { status: 202 }
      );
    }

    // SMS is optional and separate from marketing. The database default is false;
    // persist a positive consent only when the customer explicitly selected it.
    if (!order.existing && transactionalSmsOptIn) {
      await supabase.from('commerce_order_addresses')
        .update({ transactional_sms_opt_in: true })
        .eq('order_id', order.order_id);
    }

    // Attach a previously saved cart to this exact customer/store order. The RPC
    // verifies workspace, store, customer and public order token before linking.
    if (growthCartSessionId) {
      await supabase.rpc('attach_commerce_growth_cart_to_order_by_id', {
        p_cart_session_id: growthCartSessionId,
        p_order_id: order.order_id,
        p_public_token: order.public_token
      });
    }

    let paymentAmountMinor = Number(order.amount_minor);
    if (couponCode) {
      const { data: couponAttachment, error: couponAttachmentError } = await supabase.rpc('attach_commerce_coupon_to_guest_order', {
        p_public_token: order.public_token,
        p_idempotency_key: idempotencyKey,
        p_order_id: order.order_id
      });
      if (couponAttachmentError || !couponAttachment || couponAttachment.ok !== true
        || !Number.isSafeInteger(Number(couponAttachment.amount_minor))) {
        await releaseCouponReservation();
        return NextResponse.json(
          { error: 'The coupon reservation expired or could not be attached. Refresh your cart and try again.', status_url: orderStatusUrl },
          { status: 409 }
        );
      }
      paymentAmountMinor = Number(couponAttachment.amount_minor);
    }

    // Attribution is informational. Failure to record it must not block a valid purchase.
    const analyticsSecret = process.env.COMMERCE_ANALYTICS_HMAC_SECRET || serviceSecret;
    const visitorHash = growthVisitorId && analyticsSecret
      ? createHmac('sha256', analyticsSecret).update(growthVisitorId.toLowerCase()).digest('hex')
      : null;
    await supabase.rpc('attach_commerce_order_attribution', {
      p_public_token: order.public_token,
      p_share_token: attributionToken,
      p_order_id: order.order_id,
      p_visitor_hash: visitorHash
    });

    if (referralCode) {
      const referralSecret = process.env.COMMERCE_GROWTH_IDENTITY_HMAC_SECRET
        || process.env.COMMERCE_SUPABASE_SECRET_KEY || serviceSecret;
      const referredEmailHash = createHmac('sha256', referralSecret)
        .update('commerce-growth-email:' + customerEmail).digest('hex');
      const referredPhoneHash = createHmac('sha256', referralSecret)
        .update('commerce-growth-phone:' + customerPhone.replace(/[^\d+]/g, '')).digest('hex');
      await supabase.rpc('attach_commerce_referral_attribution', {
        p_public_token: order.public_token,
        p_code: referralCode,
        p_referred_email_hash: referredEmailHash,
        p_referred_phone_hash: referredPhoneHash
      });
    }

    // Replays return the existing capability URL, never initialize another charge.
    if (order.existing) {
      return NextResponse.json(
        { pending: true, order_number: order.order_number, status_url: orderStatusUrl },
        { status: 409 }
      );
    }

    if (!order.provider_reference || !Number.isSafeInteger(paymentAmountMinor) || paymentAmountMinor < 0 || !order.currency) {
      return NextResponse.json({ error: 'The payment details could not be prepared.' }, { status: 503 });
    }

    const callback = new URL('/payments/guest-return', origin);
    callback.searchParams.set('token', order.public_token);

    let checkoutUrl = '';

    try {
      if (provider === 'paystack') {
        const response = await fetch('https://api.paystack.co/transaction/initialize', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + gatewaySecret,
            'Content-Type': 'application/json'
          },
          cache: 'no-store',
          signal: AbortSignal.timeout(15000),
          body: JSON.stringify({
            email: customerEmail,
            amount: paymentAmountMinor,
            currency: order.currency,
            reference: order.provider_reference,
            callback_url: callback.toString(),
            metadata: {
              order_id: order.order_id,
              payment_attempt_id: order.payment_attempt_id,
              store_slug: storeSlug
            }
          })
        });

        const result = await response.json().catch(() => null);
        if (!response.ok || result?.status !== true) {
          await supabase.rpc('fail_guest_commerce_payment_initialization', {
            p_payment_attempt_id: order.payment_attempt_id
          });
          return NextResponse.json(
            { error: 'The payment provider declined the checkout. Your order can be retried.', status_url: orderStatusUrl },
            { status: 502 }
          );
        }
        if (result.data?.reference !== order.provider_reference || !result.data?.authorization_url) {
          return NextResponse.json(
            { pending: true, order_number: order.order_number, status_url: orderStatusUrl },
            { status: 202 }
          );
        }
        checkoutUrl = result.data.authorization_url;
      } else {
        const response = await fetch('https://api.flutterwave.com/v3/payments', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + gatewaySecret,
            'Content-Type': 'application/json'
          },
          cache: 'no-store',
          signal: AbortSignal.timeout(15000),
          body: JSON.stringify({
            tx_ref: order.provider_reference,
            amount: paymentAmountMinor / 100,
            currency: order.currency,
            redirect_url: callback.toString(),
            customer: { email: customerEmail, name: customerName, phonenumber: customerPhone },
            meta: {
              order_id: order.order_id,
              payment_attempt_id: order.payment_attempt_id,
              store_slug: storeSlug
            }
          })
        });

        const result = await response.json().catch(() => null);
        if (!response.ok || result?.status !== 'success') {
          await supabase.rpc('fail_guest_commerce_payment_initialization', {
            p_payment_attempt_id: order.payment_attempt_id
          });
          return NextResponse.json(
            { error: 'The payment provider declined the checkout. Your order can be retried.', status_url: orderStatusUrl },
            { status: 502 }
          );
        }
        if (!result.data?.link || (result.data?.tx_ref && result.data.tx_ref !== order.provider_reference)) {
          return NextResponse.json(
            { pending: true, order_number: order.order_number, status_url: orderStatusUrl },
            { status: 202 }
          );
        }
        checkoutUrl = result.data.link;
      }
    } catch {
      // Network timeouts are ambiguous: keep the attempt pending and reconcile by reference.
      return NextResponse.json(
        { pending: true, order_number: order.order_number, status_url: orderStatusUrl },
        { status: 202 }
      );
    }

    return NextResponse.json({
      checkout_url: checkoutUrl,
      order_number: order.order_number,
      status_url: orderStatusUrl
    });
  } catch {
    return NextResponse.json({ error: 'Online checkout is temporarily unavailable.' }, { status: 503 });
  }
}
