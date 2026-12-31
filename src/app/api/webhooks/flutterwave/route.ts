import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { verifyFlutterwaveSignature } from '@/lib/payments/signatures';
import {
  enqueueCommerceSubscriptionWebhook,
  recordCommerceIntegrationWebhook,
  recordCommerceSubscriptionProviderLifecycleEvent
} from '@/lib/payments/service';

type FlutterwaveWebhook = {
  id?: unknown;
  type?: unknown;
  event?: unknown;
  data?: {
    id?: unknown;
    tx_ref?: unknown;
    reference?: unknown;
    status?: unknown;
    amount?: unknown;
    currency?: unknown;
    created_at?: unknown;
    payment_plan?: unknown;
    plan?: unknown;
    subscription_id?: unknown;
    customer?: { id?: unknown; email?: unknown };
  };
};

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function readBoundedBody(request: Request, maxBytes = 64 * 1024): Promise<string | null> {
  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (declaredLength > maxBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return '';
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
  return new TextDecoder().decode(body);
}

function value(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const normalized = String(value).trim();
  return normalized.length > 0 && normalized.length <= 180 ? normalized : null;
}

export async function POST(request: Request) {
  const rawBody = await readBoundedBody(request);
  if (rawBody === null) return NextResponse.json({ error: 'Webhook payload is too large.' }, { status: 413 });

  if (!verifyFlutterwaveSignature(
    request.headers,
    [
      process.env.FLUTTERWAVE_WEBHOOK_SECRET_HASH,
      process.env.FLUTTERWAVE_SANDBOX_WEBHOOK_SECRET_HASH
    ].filter((secret): secret is string => Boolean(secret))
  )) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });
  }

  let event: FlutterwaveWebhook;
  try { event = JSON.parse(rawBody) as FlutterwaveWebhook; } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 });
  }

  const data = event.data;
  const eventType = String(event.event ?? event.type ?? '');
  if (!data || !eventType) return NextResponse.json({ error: 'Webhook event is incomplete.' }, { status: 400 });

  const configuredEnvironment = process.env.COMMERCE_PAYMENT_ENVIRONMENT;
  const environment = configuredEnvironment === 'sandbox' || configuredEnvironment === 'production'
    ? configuredEnvironment : null;
  if (!environment) return NextResponse.json({ error: 'Provider environment is not configured.' }, { status: 503 });

  const digest = createHash('sha256').update(rawBody).digest('hex');
  const email = value(data.customer?.email);
  const planId = value(data.payment_plan) ?? value(data.plan);
  const customerId = value(data.customer?.id);
  const subscriptionId = value(data.subscription_id);
  const eventId = (value(event.id) ?? `${eventType}:${value(data.id) ?? digest.slice(0, 32)}`).slice(0, 180);

  if (eventType.toLowerCase().includes('subscription') && eventType.toLowerCase().includes('cancel')) {
    try {
      await recordCommerceSubscriptionProviderLifecycleEvent({
        provider: 'flutterwave',
        providerEnvironment: environment,
        eventId,
        eventType: 'subscription.cancelled',
        providerSubscriptionId: subscriptionId ?? value(data.id),
        providerPlanId: planId,
        providerCustomerId: customerId,
        providerCustomerEmail: email
      });
      return NextResponse.json({ received: true, lifecycle_recorded: true });
    } catch {
      return NextResponse.json({ error: 'Recurring subscription event could not be reconciled.' }, { status: 503 });
    }
  }

  const providerStatus = String(data.status ?? '').toLowerCase();
  const paymentStatus = providerStatus === 'succeeded' || providerStatus === 'successful' ? 'succeeded'
    : providerStatus === 'failed' ? 'failed'
    : null;
  if (!paymentStatus) return NextResponse.json({ received: true, ignored: true });

  const transactionId = value(data.id);
  const reference = value(data.tx_ref) ?? value(data.reference);
  if (!transactionId || !reference) {
    return NextResponse.json({ error: 'Payment event was incomplete.' }, { status: 400 });
  }

  try {
    await enqueueCommerceSubscriptionWebhook({
      provider: 'flutterwave',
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
        provider_customer_email: email ?? undefined,
        paid_at: value(data.created_at) ?? undefined
      }
    });
    await recordCommerceIntegrationWebhook({ provider: 'flutterwave', reference, transactionId });
    return NextResponse.json({ received: true, queued: true });
  } catch {
    return NextResponse.json({ error: 'Webhook queue is temporarily unavailable.' }, { status: 503 });
  }
}
