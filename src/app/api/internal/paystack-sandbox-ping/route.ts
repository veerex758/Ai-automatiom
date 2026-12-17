import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function constantTimeMatches(received: string, expected: string): boolean {
  const left = Buffer.from(received);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function runSandboxPing(request: Request) {
  const expectedToken = process.env.PAYSTACK_SANDBOX_PING_TOKEN ?? '';
  const queryToken = new URL(request.url).searchParams.get('token') ?? '';
  const receivedToken = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? queryToken;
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
    webhookUrl = new URL(process.env.PAYSTACK_SANDBOX_WEBHOOK_URL ?? '');
  } catch {
    return NextResponse.json({ error: 'A sandbox webhook URL is not configured.' }, { status: 503 });
  }

  if (
    webhookUrl.protocol !== 'https:' ||
    webhookUrl.hostname !== 'commerce-platform-git-feat-commerce-foundation-victor-35bc.vercel.app' ||
    webhookUrl.pathname !== '/api/webhooks/paystack' ||
    !webhookUrl.searchParams.get('x-vercel-protection-bypass')
  ) {
    return NextResponse.json({ error: 'Sandbox webhook URL is invalid.' }, { status: 503 });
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

export async function GET(request: Request) {
  return runSandboxPing(request);
}

export async function POST(request: Request) {
  return runSandboxPing(request);
}
