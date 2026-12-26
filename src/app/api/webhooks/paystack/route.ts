import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { combinePaystackWebhookSigningSecrets, verifyPaystackSignature } from '@/lib/payments/signatures';
import { enqueueCommercePaymentWebhook, recordCommerceIntegrationWebhook } from '@/lib/payments/service';

type PaystackWebhook = { event?: unknown; data?: { id?: unknown; reference?: unknown } };

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function readBoundedBody(request: Request, maxBytes = 64 * 1024): Promise<Uint8Array | null> {
  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (declaredLength > maxBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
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
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return body;
}

export async function POST(request: Request) {
  const rawBody = await readBoundedBody(request);
  if (rawBody === null) return NextResponse.json({ error: 'Webhook payload is too large.' }, { status: 413 });

  const valid = verifyPaystackSignature(
    rawBody,
    request.headers,
    process.env.PAYSTACK_SECRET_KEY,
    combinePaystackWebhookSigningSecrets(process.env.PAYSTACK_WEBHOOK_SECRETS, process.env.PAYSTACK_SANDBOX_WEBHOOK_SECRETS)
  );
  if (!valid) return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });

  let event: PaystackWebhook;
  try { event = JSON.parse(new TextDecoder().decode(rawBody)); } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 });
  }

  const eventType = String(event?.event ?? '');
  const paymentStatus = eventType === 'charge.success' ? 'succeeded' : eventType === 'charge.failed' ? 'failed' : null;
  if (!paymentStatus) return NextResponse.json({ received: true, ignored: true });

  const transactionId = String(event.data?.id ?? '');
  const reference = String(event.data?.reference ?? '');
  if (!transactionId || transactionId.length > 180 || !reference || reference.length > 180) {
    return NextResponse.json({ error: 'Payment event was incomplete.' }, { status: 400 });
  }

  try {
    const eventId = `${eventType}:${transactionId}`;
    await enqueueCommercePaymentWebhook({
      provider: 'paystack', eventId, transactionId, eventType, reference, paymentStatus,
      payloadSha256: createHash('sha256').update(rawBody).digest('hex')
    });
    await recordCommerceIntegrationWebhook({ provider: 'paystack', reference, transactionId });
    return NextResponse.json({ received: true, queued: true });
  } catch {
    return NextResponse.json({ error: 'Webhook queue is temporarily unavailable.' }, { status: 503 });
  }
}
