import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  combinePaystackWebhookSigningSecrets,
  verifyPaystackSignature
} from '@/lib/payments/signatures';
import {
  enqueueCommerceSubscriptionWebhook,
  recordCommerceIntegrationWebhook,
  recordCommerceSubscriptionProviderLifecycleEvent
} from '@/lib/payments/service';

type PaystackValue = string | number | null | undefined;
type PaystackObject = { id?: PaystackValue; plan_code?: PaystackValue; subscription_code?: PaystackValue };
type PaystackWebhook = {
  event?: unknown;
  data?: {
    id?: PaystackValue;
    reference?: PaystackValue;
    invoice_code?: PaystackValue;
    paid_at?: PaystackValue;
    transaction_date?: PaystackValue;
    domain?: PaystackValue;
    plan?: PaystackValue | PaystackObject;
    plan_object?: PaystackObject;
    subscription_code?: PaystackValue;
    subscription?: PaystackObject & { next_payment_date?: PaystackValue; plan?: PaystackValue | PaystackObject };
    next_payment_date?: PaystackValue;
    customer?: { id?: PaystackValue; customer_code?: PaystackValue; email?: PaystackValue };
  };
};

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function readBoundedBody(request: Request, maxBytes = 64 * 1024): Promise<Uint8Array | null> {
  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (declaredLength > maxBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

function nonEmpty(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const normalized = String(value).trim();
  return normalized.length > 0 && normalized.length <= 180 ? normalized : null;
}

function providerPlanId(data: NonNullable<PaystackWebhook['data']>): string | null {
  const raw = typeof data.plan === 'string'
    ? data.plan
    : data.plan && typeof data.plan === 'object' ? nonEmpty(data.plan.plan_code) : null;
  const nested = data.plan_object?.plan_code
    ?? (data.subscription?.plan && typeof data.subscription.plan === 'object'
      ? data.subscription.plan.plan_code : null);
  const candidate = raw ?? nonEmpty(nested);
  return candidate?.startsWith('PLN_') ? candidate : null;
}

function providerEnvironment(data: NonNullable<PaystackWebhook['data']>): 'sandbox' | 'production' | null {
  const domain = String(data.domain ?? '').toLowerCase();
  if (domain === 'test') return 'sandbox';
  if (domain === 'live') return 'production';
  const configured = process.env.COMMERCE_PAYMENT_ENVIRONMENT;
  return configured === 'sandbox' || configured === 'production' ? configured : null;
}

export async function POST(request: Request) {
  const rawBody = await readBoundedBody(request);
  if (rawBody === null) return NextResponse.json({ error: 'Webhook payload is too large.' }, { status: 413 });

  const valid = verifyPaystackSignature(
    rawBody,
    request.headers,
    process.env.PAYSTACK_SECRET_KEY,
    combinePaystackWebhookSigningSecrets(
      process.env.PAYSTACK_WEBHOOK_SECRETS,
      process.env.PAYSTACK_SANDBOX_WEBHOOK_SECRETS
    )
  );
  if (!valid) return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });

  let event: PaystackWebhook;
  try {
    event = JSON.parse(new TextDecoder().decode(rawBody)) as PaystackWebhook;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 });
  }

  const eventType = String(event?.event ?? '');
  const data = event.data;
  if (!data || !eventType) return NextResponse.json({ error: 'Webhook event is incomplete.' }, { status: 400 });

  const environment = providerEnvironment(data);
  if (!environment) return NextResponse.json({ error: 'Provider environment is not configured.' }, { status: 503 });

  const planId = providerPlanId(data);
  const subscriptionId = nonEmpty(data.subscription_code) ?? nonEmpty(data.subscription?.subscription_code);
  const customerId = nonEmpty(data.customer?.customer_code) ?? nonEmpty(data.customer?.id);
  const customerEmail = nonEmpty(data.customer?.email);
  const nextPaymentAt = nonEmpty(data.next_payment_date) ?? nonEmpty(data.subscription?.next_payment_date);
  const digest = createHash('sha256').update(rawBody).digest('hex');
  const eventId = `${eventType}:${nonEmpty(data.id) ?? subscriptionId ?? nonEmpty(data.invoice_code) ?? digest.slice(0, 32)}`.slice(0, 180);

  // Provider subscription lifecycle webhooks are signed and update the contract
  // mapping only. They do not grant paid access; only a verified charge can do that.
  if (eventType === 'subscription.create' || eventType === 'subscription.disable' || eventType === 'subscription.not_renew') {
    if (!subscriptionId) return NextResponse.json({ error: 'Provider subscription identifier is missing.' }, { status: 400 });
    try {
      await recordCommerceSubscriptionProviderLifecycleEvent({
        provider: 'paystack',
        providerEnvironment: environment,
        eventId,
        eventType,
        providerSubscriptionId: subscriptionId,
        providerPlanId: planId,
        providerCustomerId: customerId,
        providerCustomerEmail: customerEmail,
        nextPaymentAt
      });
      return NextResponse.json({ received: true, lifecycle_recorded: true });
    } catch {
      return NextResponse.json({ error: 'Recurring subscription event could not be reconciled.' }, { status: 503 });
    }
  }

  const paymentStatus = eventType === 'charge.success' ? 'succeeded'
    : eventType === 'charge.failed' || eventType === 'invoice.payment_failed' ? 'failed'
    : null;
  if (!paymentStatus) return NextResponse.json({ received: true, ignored: true });

  const transactionId = nonEmpty(data.id) ?? nonEmpty(data.invoice_code);
  // Keep a provider-issued reference only. Subscription IDs and webhook event IDs
  // are not payment references and cannot be used to verify a charge transaction.
  const reference = nonEmpty(data.reference) ?? nonEmpty(data.invoice_code);
  if (!transactionId || !reference) {
    return NextResponse.json({ error: 'Payment event is missing its provider transaction reference.' }, { status: 400 });
  }

  try {
    await enqueueCommerceSubscriptionWebhook({
      provider: 'paystack',
      eventId,
      transactionId,
      eventType,
      reference,
      paymentStatus,
      payloadSha256: digest,
      providerMetadata: {
        provider_environment: environment,
        provider_plan_id: planId ?? undefined,
        provider_subscription_id: subscriptionId ?? undefined,
        provider_customer_id: customerId ?? undefined,
        provider_customer_email: customerEmail ?? undefined,
        paid_at: nonEmpty(data.paid_at) ?? nonEmpty(data.transaction_date) ?? undefined,
        next_payment_at: nonEmpty(data.next_payment_date) ?? nonEmpty(data.subscription?.next_payment_date) ?? undefined
      }
    });
    if (eventType === 'charge.success' || eventType === 'charge.failed') {
      await recordCommerceIntegrationWebhook({ provider: 'paystack', reference, transactionId });
    }
    return NextResponse.json({ received: true, queued: true });
  } catch {
    return NextResponse.json({ error: 'Webhook queue is temporarily unavailable.' }, { status: 503 });
  }
}
