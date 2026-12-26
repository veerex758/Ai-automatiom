import 'server-only';

import { timingSafeEqual } from 'node:crypto';
import { resolve4, resolve6 } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request as httpsRequest } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import {
  decryptCommerceWebhookSecret,
  isPublicWebhookIp,
  normalizeWebhookUrl,
  signCommerceWebhook
} from '@/lib/outbound-webhooks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type ClaimedDelivery = {
  delivery_id: string;
  workspace_id: string;
  endpoint_id: string;
  destination_url: string;
  event_key: string;
  event_type: string;
  payload: Record<string, unknown>;
  attempt_count: number;
  lease_token: string;
  secret_ciphertext: string;
  secret_iv: string;
  secret_auth_tag: string;
};

function constantTimeEqual(left: string, right: string) {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

async function resolvePublicDestination(hostname: string) {
  if (!hostname || isIP(hostname)) throw new Error('destination_invalid');
  const [v4, v6] = await Promise.all([
    resolve4(hostname).catch(() => [] as string[]),
    resolve6(hostname).catch(() => [] as string[])
  ]);
  const addresses = [
    ...v4.map(address => ({ address, family: 4 as const })),
    ...v6.map(address => ({ address, family: 6 as const }))
  ];
  if (!addresses.length) throw new Error('dns_resolution_failed');
  // Refuse mixed public/private DNS answers too. The request is pinned to the
  // inspected address below, preventing a second DNS lookup from rebinding.
  if (addresses.some(entry => !isPublicWebhookIp(entry.address))) {
    throw new Error('destination_resolves_to_non_public_ip');
  }
  return addresses[0];
}

function sendSignedWebhook(
  destination: string,
  eventType: string,
  deliveryId: string,
  rawBody: string,
  secret: string
): Promise<{ status: number }> {
  return new Promise(async (resolve, reject) => {
    const normalized = normalizeWebhookUrl(destination);
    if (!normalized || normalized !== destination) return reject(new Error('destination_invalid'));
    const url = new URL(normalized);
    let pinned: Awaited<ReturnType<typeof resolvePublicDestination>>;
    try {
      pinned = await resolvePublicDestination(url.hostname);
    } catch (error) {
      return reject(error);
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const signature = signCommerceWebhook(secret, timestamp, rawBody);
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(rawBody, 'utf8')),
      'User-Agent': 'Commerce-Webhooks/1.0',
      'X-Commerce-Event': eventType,
      'X-Commerce-Delivery': deliveryId,
      'X-Commerce-Timestamp': String(timestamp),
      'X-Commerce-Signature': signature
    };

    const lookup = ((_hostname: string, _options: unknown, callback: (error: NodeJS.ErrnoException | null, address: string, family: number) => void) => {
      callback(null, pinned.address, pinned.family);
    }) as never;

    const req = httpsRequest({
      protocol: 'https:',
      hostname: url.hostname,
      port: 443,
      path: url.pathname + url.search,
      method: 'POST',
      headers,
      servername: url.hostname,
      lookup,
      timeout: 10000
    }, (response: IncomingMessage) => {
      const status = Number(response.statusCode ?? 0);
      // No redirect following and no response-body collection: endpoint
      // responses cannot cause SSRF or unbounded memory use.
      response.resume();
      response.once('end', () => {
        if (status >= 100 && status <= 599) resolve({ status });
        else reject(new Error('invalid_http_response'));
      });
    });

    req.once('timeout', () => req.destroy(new Error('request_timeout')));
    req.once('error', () => reject(new Error('outbound_request_failed')));
    req.end(rawBody);
  });
}

function safeErrorCode(error: unknown) {
  const code = error instanceof Error ? error.message : 'delivery_failed';
  return /^[a-z0-9_:-]{1,80}$/.test(code) ? code : 'delivery_failed';
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const expectedSecret = process.env.COMMERCE_OUTBOUND_WEBHOOK_WORKER_SECRET ?? '';
  const providedSecret = request.headers.get('x-commerce-worker-secret') ?? '';
  if (!expectedSecret || !providedSecret || !constantTimeEqual(expectedSecret, providedSecret)) {
    return Response.json({ error: 'Unauthorized worker request.' }, { status: 401 });
  }

  const encryptionKey = process.env.COMMERCE_WEBHOOK_ENCRYPTION_KEY;
  if (!encryptionKey) return Response.json({ error: 'Webhook encryption is not configured.' }, { status: 503 });

  let admin: ReturnType<typeof createCommerceAdminClient>;
  try { admin = createCommerceAdminClient(); } catch {
    return Response.json({ error: 'Commerce database configuration is unavailable.' }, { status: 503 });
  }

  const body = await request.json().catch(() => ({})) as { batch_size?: unknown };
  const batchSize = body.batch_size === undefined ? 10 : Number(body.batch_size);
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 50) {
    return Response.json({ error: 'batch_size must be between 1 and 50.' }, { status: 400 });
  }

  const { data, error } = await admin.rpc('claim_commerce_outbound_webhook_deliveries', {
    p_batch_size: batchSize
  });
  if (error) {
    try {
      await admin.rpc('report_commerce_worker_heartbeat', {
        p_worker_name: 'outbound-webhooks',
        p_success: false,
        p_duration_ms: Date.now() - startedAt,
        p_error_code: 'queue_claim_failed',
        p_metadata: {}
      });
    } catch {
      // A monitoring failure must not hide the queue error.
    }
    return Response.json({ error: 'Outbound webhook queue could not be claimed.' }, { status: 503 });
  }

  const deliveries = (data ?? []) as ClaimedDelivery[];
  const outcomes: Record<string, number> = {};
  for (const delivery of deliveries) {
    let success = false;
    let httpStatus: number | null = null;
    let errorCode: string | null = null;
    try {
      if (!delivery.lease_token || !delivery.delivery_id || !delivery.event_type || !delivery.payload
        || !delivery.secret_ciphertext || !delivery.secret_iv || !delivery.secret_auth_tag) {
        throw new Error('delivery_record_invalid');
      }
      const secret = decryptCommerceWebhookSecret({
        ciphertext: delivery.secret_ciphertext,
        iv: delivery.secret_iv,
        authTag: delivery.secret_auth_tag
      }, encryptionKey);
      const rawBody = JSON.stringify({
        id: delivery.event_key,
        type: delivery.event_type,
        created_at: new Date().toISOString(),
        data: delivery.payload
      });
      const response = await sendSignedWebhook(delivery.destination_url, delivery.event_type, delivery.delivery_id, rawBody, secret);
      httpStatus = response.status;
      success = httpStatus >= 200 && httpStatus < 300;
      if (!success) errorCode = 'receiver_http_' + httpStatus;
    } catch (error) {
      errorCode = safeErrorCode(error);
    }

    const { data: outcome, error: finishError } = await admin.rpc('finish_commerce_outbound_webhook_delivery', {
      p_delivery_id: delivery.delivery_id,
      p_lease_token: delivery.lease_token,
      p_success: success,
      p_http_status: httpStatus,
      p_error_code: errorCode
    });
    const label = finishError ? 'finish_failed' : String(outcome ?? 'unknown');
    outcomes[label] = (outcomes[label] ?? 0) + 1;
  }

  const heartbeatOk = !outcomes.finish_failed;
  try {
    await admin.rpc('report_commerce_worker_heartbeat', {
      p_worker_name: 'outbound-webhooks',
      p_success: heartbeatOk,
      p_duration_ms: Date.now() - startedAt,
      p_error_code: heartbeatOk ? null : 'delivery_finish_failed',
      p_metadata: { claimed: deliveries.length, outcomes }
    });
  } catch {
    // Monitoring must never prevent webhook delivery results from being returned.
  }

  return Response.json({
    claimed: deliveries.length,
    outcomes
  }, { headers: { 'Cache-Control': 'no-store' } });
}
