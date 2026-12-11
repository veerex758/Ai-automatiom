import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { verifyFlutterwaveSignature } from '@/lib/payments/signatures';
import { applyVerifiedPayment, getPendingPaymentExpectation } from '@/lib/payments/service';
import { verifyFlutterwaveTransaction } from '@/lib/payments/gateway-verification';

type FlutterwaveWebhook = {
  data?: { id?: unknown; tx_ref?: unknown; reference?: unknown; status?: unknown };
};

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const rawBody = await request.text();

  if (!verifyFlutterwaveSignature(request.headers, process.env.FLUTTERWAVE_WEBHOOK_SECRET_HASH)) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });
  }

  let event: FlutterwaveWebhook;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 });
  }

  const status = String(event.data?.status ?? '').toLowerCase();
  const paymentStatus = status === 'successful' ? 'succeeded' : status === 'failed' ? 'failed' : null;

  if (!paymentStatus) {
    return NextResponse.json({ received: true, ignored: true });
  }

  const reference = String(event.data?.tx_ref ?? event.data?.reference ?? '');
  const eventId = String(event.data?.id ?? '');
  if (!reference || !/^\d+$/.test(eventId)) {
    return NextResponse.json({ error: 'Payment event was incomplete.' }, { status: 400 });
  }

  const secret = process.env.FLUTTERWAVE_SECRET_KEY;
  if (!secret) return NextResponse.json({ error: 'Payment verification is not configured.' }, { status: 503 });

  try {
    const expected = await getPendingPaymentExpectation('flutterwave', reference);
    if (!expected) return NextResponse.json({ received: true, ignored: true });

    const verified = await verifyFlutterwaveTransaction({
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
      provider: 'flutterwave',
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
