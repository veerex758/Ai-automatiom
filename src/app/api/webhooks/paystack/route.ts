import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { verifyPaystackSignature } from '@/lib/payments/signatures';
import { applyVerifiedPayment } from '@/lib/payments/service';

type PaystackWebhook = { event?: unknown; data?: { id?: unknown; reference?: unknown; amount?: unknown; currency?: unknown } };

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const rawBody = await request.text();
  const valid = verifyPaystackSignature(
    rawBody,
    request.headers,
    process.env.PAYSTACK_WEBHOOK_SECRET,
    process.env.PAYSTACK_SECRET_KEY
  );

  if (!valid) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });
  }

  let event: PaystackWebhook;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 });
  }

  const data = event?.data;
  const eventType = String(event?.event ?? '');
  const paymentStatus =
    eventType === 'charge.success' ? 'succeeded' :
    eventType === 'charge.failed' ? 'failed' : null;

  if (!paymentStatus) {
    return NextResponse.json({ received: true, ignored: true });
  }

  const reference = String(data?.reference ?? '');
  const eventId = String(data?.id ?? reference);
  const amountMinor = Number(data?.amount);
  const currency = String(data?.currency ?? '').toUpperCase();

  if (!reference || !eventId || !Number.isSafeInteger(amountMinor) || amountMinor < 0 || !/^[A-Z]{3}$/.test(currency)) {
    return NextResponse.json({ error: 'Payment event was incomplete.' }, { status: 400 });
  }

  try {
    await applyVerifiedPayment({
      provider: 'paystack',
      eventId,
      reference,
      paymentStatus,
      amountMinor,
      currency,
      payloadSha256: createHash('sha256').update(rawBody).digest('hex')
    });
    return NextResponse.json({ received: true });
  } catch {
    return NextResponse.json({ error: 'Payment event processing failed.' }, { status: 503 });
  }
}
