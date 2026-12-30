import { getCommerceSupabaseAdminSecret } from '@/lib/supabase/admin-config';
import { createHmac } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createCommercePaymentService } from '@/lib/payments/service';
import { getConfiguredPaymentProviderSecret } from '@/lib/payments/config';
import { isCommercePaymentWorkerEnabled } from '@/lib/payments/config';
import { createCommerceProviderReference } from '@/lib/payments/references';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RetryResult = {
  existing: boolean;
  error?: string;
  order_id?: string;
  order_number?: string;
  public_token?: string;
  payment_attempt_id?: string;
  provider_reference?: string;
  amount_minor?: number;
  currency?: string;
  customer_email?: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  provider_environment?: 'sandbox' | 'production' | 'unknown';
};

function orderStatusUrl(origin: string, token: string) {
  return new URL('/order-status/' + encodeURIComponent(token), origin).toString();
}

export async function POST(request: Request) {
  if (!isCommercePaymentWorkerEnabled()) {
    return NextResponse.json({ error: 'Online payments are not enabled until the payment worker is verified.' }, { status: 503 });
  }

  const serviceSecret = getCommerceSupabaseAdminSecret();
  const publicUrl = process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY;

  if (!serviceSecret || !publicUrl || !publishableKey) {
    return NextResponse.json({ error: 'Online checkout is not configured yet.' }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid payment retry request.' }, { status: 400 });
  }

  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid payment retry request.' }, { status: 400 });
  }

  const input = body as Record<string, unknown>;
  const token = typeof input.public_token === 'string' ? input.public_token : '';
  const provider = input.provider === 'flutterwave' ? 'flutterwave' : input.provider === 'paystack' ? 'paystack' : null;
  if (!/^[0-9a-f]{32}$/.test(token) || !provider) {
    return NextResponse.json({ error: 'Invalid payment retry request.' }, { status: 400 });
  }

  const providerEnvironment = process.env.COMMERCE_PAYMENT_ENVIRONMENT;
  if (providerEnvironment !== 'sandbox' && providerEnvironment !== 'production') {
    return NextResponse.json({ error: 'Online payment mode is not configured for this environment.' }, { status: 503 });
  }

  const gatewaySecret = getConfiguredPaymentProviderSecret(provider);
  if (!gatewaySecret) {
    return NextResponse.json({ error: 'This payment provider is not configured yet.' }, { status: 503 });
  }

  const clientIp = request.headers.get('x-real-ip')
    ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    ?? 'unknown';
  const rateLimitKey = createHmac('sha256', serviceSecret).update(clientIp).digest('hex');
  const reference = createCommerceProviderReference();
  const origin = new URL(request.url).origin;
  const statusUrl = orderStatusUrl(origin, token);

  try {
    const supabase = createCommercePaymentService();
    const { data, error } = await supabase.rpc('create_guest_commerce_payment_retry', {
      p_public_token: token,
      p_provider: provider,
      p_rate_limit_key: rateLimitKey,
      p_payment_reference: reference,
      p_provider_environment: providerEnvironment
    });

    if (error) {
      return NextResponse.json({ error: 'We could not prepare a payment retry.' }, { status: 503 });
    }

    const attempt = data as RetryResult | null;
    if (!attempt) {
      return NextResponse.json({ error: 'We could not prepare a payment retry.' }, { status: 503 });
    }
    if (attempt.error === 'not_found') {
      return NextResponse.json({ error: 'This order link is not valid.' }, { status: 404 });
    }
    if (attempt.error === 'not_retryable') {
      return NextResponse.json({ error: 'This order is not eligible for another payment attempt.', status_url: statusUrl }, { status: 409 });
    }
    if (attempt.error === 'stock_reservation_missing') {
      return NextResponse.json({ error: 'The inventory hold has expired. Please contact the store before paying again.', status_url: statusUrl }, { status: 409 });
    }
    if (attempt.error === 'payment_environment_mismatch') {
      return NextResponse.json({ error: 'This payment attempt belongs to another payment environment. Continue from its original checkout link or contact the seller.' }, { status: 409 });
    }
    if (attempt.error === 'rate_limited') {
      return NextResponse.json({ error: 'Too many payment attempts. Please wait a few minutes.' }, { status: 429 });
    }
    if (attempt.provider_environment !== providerEnvironment) {
      return NextResponse.json({ error: 'The payment environment could not be verified for this attempt.' }, { status: 409 });
    }
    if (!attempt.payment_attempt_id || attempt.existing) {
      return NextResponse.json({ pending: true, status_url: statusUrl }, { status: 409 });
    }
    if (!attempt.provider_reference || !attempt.customer_email || !attempt.currency
      || !Number.isSafeInteger(Number(attempt.amount_minor))) {
      return NextResponse.json({ error: 'The payment details are incomplete.' }, { status: 503 });
    }

    const callback = new URL('/payments/guest-return', origin);
    callback.searchParams.set('token', token);

    try {
      let checkoutUrl = '';

      if (provider === 'paystack') {
        const response = await fetch('https://api.paystack.co/transaction/initialize', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + gatewaySecret, 'Content-Type': 'application/json' },
          cache: 'no-store',
          signal: AbortSignal.timeout(15000),
          body: JSON.stringify({
            email: attempt.customer_email,
            amount: Number(attempt.amount_minor),
            currency: attempt.currency,
            reference: attempt.provider_reference,
            callback_url: callback.toString(),
            metadata: { order_id: attempt.order_id, payment_attempt_id: attempt.payment_attempt_id }
          })
        });
        const result = await response.json().catch(() => null);

        if (!response.ok || result?.status !== true) {
          await supabase.rpc('fail_guest_commerce_payment_initialization', {
            p_payment_attempt_id: attempt.payment_attempt_id
          });
          return NextResponse.json({
            error: 'The payment provider declined this retry. You can try another provider.',
            status_url: statusUrl
          }, { status: 502 });
        }

        if (result.data?.reference !== attempt.provider_reference || !result.data?.authorization_url) {
          return NextResponse.json({ pending: true, status_url: statusUrl }, { status: 202 });
        }
        checkoutUrl = result.data.authorization_url;
      } else {
        const response = await fetch('https://api.flutterwave.com/v3/payments', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + gatewaySecret, 'Content-Type': 'application/json' },
          cache: 'no-store',
          signal: AbortSignal.timeout(15000),
          body: JSON.stringify({
            tx_ref: attempt.provider_reference,
            amount: Number(attempt.amount_minor) / 100,
            currency: attempt.currency,
            redirect_url: callback.toString(),
            customer: {
              email: attempt.customer_email,
              name: attempt.customer_name,
              phonenumber: attempt.customer_phone
            },
            meta: { order_id: attempt.order_id, payment_attempt_id: attempt.payment_attempt_id }
          })
        });
        const result = await response.json().catch(() => null);

        if (!response.ok || result?.status !== 'success') {
          await supabase.rpc('fail_guest_commerce_payment_initialization', {
            p_payment_attempt_id: attempt.payment_attempt_id
          });
          return NextResponse.json({
            error: 'The payment provider declined this retry. You can try another provider.',
            status_url: statusUrl
          }, { status: 502 });
        }

        if (!result.data?.link || (result.data?.tx_ref && result.data.tx_ref !== attempt.provider_reference)) {
          return NextResponse.json({ pending: true, status_url: statusUrl }, { status: 202 });
        }
        checkoutUrl = result.data.link;
      }

      return NextResponse.json({ checkout_url: checkoutUrl, status_url: statusUrl });
    } catch {
      // A timeout is ambiguous. Do not create another attempt or release the stock hold automatically.
      return NextResponse.json({ pending: true, status_url: statusUrl }, { status: 202 });
    }
  } catch {
    return NextResponse.json({ error: 'Payment retry is temporarily unavailable.' }, { status: 503 });
  }
}
