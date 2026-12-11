import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { verifyPaystackSignature } from '@/lib/payments/signatures';
import { applyVerifiedPayment, getPendingPaymentExpectation } from '@/lib/payments/service';
import { verifyPaystackTransaction } from '@/lib/payments/gateway-verification';

type PaystackWebhook = {
  event?: unknown;
  data?: { id?: unknown; reference?: unknown };
};

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const rawBody = await request.text();
  const signingSecret = process.env.PAYSTACK_WEBHOOK_SECRET;
  const legacySecret = process.env.PAYSTACK_SECRET_KEY;
  const valid = verifyPaystackSignature(rawBody, request.headers, signingSecret, legacySecret);

  if (!valid) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });
  }

  let event: PaystackWebhook;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 });
  }

  const eventType = String(event?.event ?? '');
  const paymentStatus =
    eventType === 'charge.success' ? 'succeeded' :
    eventType === 'charge.failed' ? 'failed' : null;

  if (!paymentStatus) {
    return NextResponse.json({ received: true, ignored: true });
  }

  const reference = String(event.data?.reference ?? '');
  const eventId = String(event.data?.id ?? '');
  if (!reference || !eventId) {
    return NextResponse.json({ error: 'Payment event was incomplete.' }, { status: 400 });
  }

  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return NextResponse.json({ error: 'Payment verification is not configured.' }, { status: 503 });

  try {
    const expected = await getPendingPaymentExpectation('paystack', reference);
    if (!expected) return NextResponse.json({ received: true, ignored: true });

    const verified = await verifyPaystackTransaction({
      reference,
      eventId,
      paymentStatus,
      amountMinor: expected.amountMinor,
      currency: expected.currency
    }, secret);

    if (!verified) {
      return NextResponse.json({ received: true, verified: false, ignored: true });
    }

    await applyVerifiedPayment({
      provider: 'paystack',
      eventId,
      reference,
      paymentStatus,
      amountMinor: expected.amountMinor,
      currency: expected.currency,
      payloadSha256: createHash('sha256').update(rawBody).digest('hex')
    });
    return NextResponse.json({ received: true });
  } catch {
    return NextResponse.json({ error: 'Payment verification or processing failed.' }, { status: 503 });
  }
}
