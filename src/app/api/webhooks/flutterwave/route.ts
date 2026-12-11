import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { verifyFlutterwaveSignature } from '@/lib/payments/signatures';
import { applyVerifiedPayment } from '@/lib/payments/service';

type FlutterwaveWebhook = { data?: { id?: unknown; tx_ref?: unknown; reference?: unknown; amount?: unknown; currency?: unknown; status?: unknown } };

type FlutterwaveWebhook = { data?: { id?: unknown; tx_ref?: unknown; reference?: unknown; amount?: unknown; currency?: unknown; status?: unknown } };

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

  const data = event?.data;
  const status = String(data?.status ?? '').toLowerCase();
  const paymentStatus = status === 'successful' ? 'succeeded' : status === 'failed' ? 'failed' : null;

  if (!paymentStatus) {
    return NextResponse.json({ received: true, ignored: true });
  }

  const reference = String(data?.tx_ref ?? data?.reference ?? '');
  const eventId = String(data?.id ?? reference);
  const amount = Number(data?.amount);
  const currency = String(data?.currency ?? '').toUpperCase();
  const amountMinor = Math.round(amount * 100);

  if (!reference || !eventId || !Number.isFinite(amount) || amountMinor < 0 || !Number.isSafeInteger(amountMinor) || !/^[A-Z]{3}$/.test(currency)) {
    return NextResponse.json({ error: 'Payment event was incomplete.' }, { status: 400 });
  }

  try {
    await applyVerifiedPayment({
      provider: 'flutterwave',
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
