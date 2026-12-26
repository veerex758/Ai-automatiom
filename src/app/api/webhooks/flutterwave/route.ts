import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { verifyFlutterwaveSignature } from '@/lib/payments/signatures';
import { enqueueCommercePaymentWebhook, recordCommerceIntegrationWebhook } from '@/lib/payments/service';

type FlutterwaveWebhook = {
  id?: unknown;
  type?: unknown;
  event?: unknown;
  data?: { id?: unknown; tx_ref?: unknown; reference?: unknown; status?: unknown };
};

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function readBoundedBody(request: Request, maxBytes = 64 * 1024) {
  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (declaredLength > maxBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return '';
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
  return new TextDecoder().decode(body);
}

export async function POST(request: Request) {
  const rawBody = await readBoundedBody(request);
  if (rawBody === null) return NextResponse.json({ error: 'Webhook payload is too large.' }, { status: 413 });

  if (!verifyFlutterwaveSignature(request.headers, [process.env.FLUTTERWAVE_WEBHOOK_SECRET_HASH, process.env.FLUTTERWAVE_SANDBOX_WEBHOOK_SECRET_HASH].filter((value): value is string => Boolean(value)))) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });
  }

  let event: FlutterwaveWebhook;
  try { event = JSON.parse(rawBody); } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 });
  }

  const providerStatus = String(event.data?.status ?? '').toLowerCase();
  const paymentStatus = providerStatus === 'succeeded' || providerStatus === 'successful' ? 'succeeded'
    : providerStatus === 'failed' ? 'failed' : null;
  if (!paymentStatus) return NextResponse.json({ received: true, ignored: true });

  const eventType = String(event.event ?? event.type ?? '');
  const transactionId = String(event.data?.id ?? '');
  const reference = String(event.data?.tx_ref ?? event.data?.reference ?? '');
  const eventId = String(event.id ?? (eventType + ':' + transactionId + ':' + paymentStatus));

  if (!/^\d+$/.test(transactionId) || transactionId.length > 32 || !reference || reference.length > 180
    || !eventId || eventId.length > 180) {
    return NextResponse.json({ error: 'Payment event was incomplete.' }, { status: 400 });
  }

  try {
    await enqueueCommercePaymentWebhook({
      provider: 'flutterwave', eventId, transactionId, eventType, reference, paymentStatus,
      payloadSha256: createHash('sha256').update(rawBody).digest('hex')
    });
    await recordCommerceIntegrationWebhook({ provider: 'flutterwave', reference, transactionId });
    return NextResponse.json({ received: true, queued: true });
  } catch {
    return NextResponse.json({ error: 'Webhook queue is temporarily unavailable.' }, { status: 503 });
  }
}
