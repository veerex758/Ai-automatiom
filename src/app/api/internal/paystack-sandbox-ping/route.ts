import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EXPECTED_HOST = 'commerce-platform-git-feat-commerce-foundation-victor-35bc.vercel.app';
const WEBHOOK_PATH = '/api/webhooks/paystack';

function constantTimeMatches(received: string, expected: string): boolean {
  const left = Buffer.from(received);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function POST(request: Request) {
  const expectedToken = process.env.PAYSTACK_SANDBOX_PING_TOKEN ?? '';
  const receivedToken = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!expectedToken || !receivedToken || !constantTimeMatches(receivedToken, expectedToken)) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  if (process.env.VERCEL_ENV !== 'preview' || process.env.COMMERCE_PAYMENT_ENVIRONMENT !== 'sandbox') {
    return NextResponse.json({ error: 'Sandbox Preview only.' }, { status: 404 });
  }

  const apiSecret = process.env.PAYSTACK_SECRET_KEY ?? '';
  if (!apiSecret.startsWith('sk_test_')) {
    return NextResponse.json({ error: 'A Paystack test-mode secret key is not configured.' }, { status: 503 });
  }

  let webhookUrl: URL;
  try {
    const body = await request.json() as { webhookUrl?: unknown };
    if (typeof body.webhookUrl !== 'string') throw new Error('Missing URL');
    webhookUrl = new URL(body.webhookUrl);
  } catch {
    return NextResponse.json({ error: 'A valid webhookUrl is required.' }, { status: 400 });
  }

  if (
    webhookUrl.protocol !== 'https:' ||
    webhookUrl.hostname !== EXPECTED_HOST ||
    webhookUrl.pathname !== WEBHOOK_PATH ||
    !webhookUrl.searchParams.get('x-vercel-protection-bypass')
  ) {
    return NextResponse.json({ error: 'Webhook URL must target the protected Commerce Preview endpoint.' }, { status: 400 });
  }

  const headers = {
    authorization: `Bearer ${apiSecret}`,
    'content-type': 'application/json'
  };

  try {
    const createResponse = await fetch('https://api.paystack.co/integration/webhooks/endpoints', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Commerce Preview sandbox webhook verification',
        url: webhookUrl.toString(),
        events: ['charge.success']
      }),
      cache: 'no-store'
    });
    const created = await createResponse.json() as {
      status?: boolean;
      data?: { webhook_url_code?: string };
    };
    const endpointCode = created.data?.webhook_url_code;
    if (!createResponse.ok || !created.status || !endpointCode) {
      return NextResponse.json({
        error: 'Paystack could not register the Preview webhook endpoint.',
        paystackStatus: createResponse.status
      }, { status: 502 });
    }

    const pingResponse = await fetch(
      `https://api.paystack.co/integration/webhooks/endpoints/${encodeURIComponent(endpointCode)}/ping`,
      { method: 'POST', headers, cache: 'no-store' }
    );
    const ping = await pingResponse.json() as {
      status?: boolean;
      data?: { ok?: boolean; http_status?: number | null; latency_ms?: number };
    };

    return NextResponse.json({
      endpointCreated: true,
      pingRequestAccepted: pingResponse.ok && Boolean(ping.status),
      delivered: Boolean(ping.data?.ok),
      webhookHttpStatus: ping.data?.http_status ?? null,
      latencyMs: ping.data?.latency_ms ?? null
    }, { status: pingResponse.ok && ping.status ? 200 : 502 });
  } catch {
    return NextResponse.json({ error: 'Paystack sandbox webhook ping failed.' }, { status: 502 });
  }
}
