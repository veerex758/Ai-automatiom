import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  enqueueCommerceSubscriptionWebhook,
  recordCommerceIntegrationWebhook,
  recordCommerceSubscriptionProviderLifecycleEvent
} = vi.hoisted(() => ({
  enqueueCommerceSubscriptionWebhook: vi.fn(),
  recordCommerceIntegrationWebhook: vi.fn(),
  recordCommerceSubscriptionProviderLifecycleEvent: vi.fn()
}));

vi.mock('@/lib/payments/service', () => ({
  enqueueCommerceSubscriptionWebhook,
  enqueueCommerceSubscriptionWebhook: enqueueCommerceSubscriptionWebhook,
  recordCommerceIntegrationWebhook
}));

import { POST } from './route';

const signingSecret = 'whsec_route_test_secret';
const apiSecret = 'sk_test_route_api_secret';

function signedRequest(body: string, overrides: Record<string, string> = {}) {
  const timestamp = Math.floor(Date.now() / 1000);
  const digest = createHmac('sha512', signingSecret)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  return new Request('https://commerce-preview.example/api/webhooks/paystack', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Paystack-Signature': `t=${timestamp},v1=whk_route_test:${digest}`,
      ...overrides
    },
    body
  });
}

describe('POST /api/webhooks/paystack', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    recordCommerceIntegrationWebhook.mockResolvedValue(true);
    process.env.PAYSTACK_SECRET_KEY = apiSecret;
    process.env.PAYSTACK_WEBHOOK_SECRETS = signingSecret;
    process.env.COMMERCE_PAYMENT_ENVIRONMENT = 'sandbox';
    enqueueCommerceSubscriptionWebhook.mockResolvedValue({ queued: true, duplicate: false, event_id: 'event-id' });
    recordCommerceSubscriptionProviderLifecycleEvent.mockResolvedValue(true);
    process.env.COMMERCE_PAYMENT_ENVIRONMENT = 'sandbox';
  });

  it('verifies the raw request body and durably enqueues a valid payment event', async () => {
    const body = JSON.stringify({
      event: 'charge.success',
      data: { id: 8123, reference: 'commerce-ref-1' }
    });
    enqueueCommerceSubscriptionWebhook.mockResolvedValue(undefined);

    const response = await POST(signedRequest(body));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, queued: true });
    expect(recordCommerceIntegrationWebhook).toHaveBeenCalledWith({ provider: 'paystack', reference: 'commerce-ref-1', transactionId: '8123' });
    expect(enqueueCommerceSubscriptionWebhook).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'paystack',
      eventId: 'charge.success:8123',
      transactionId: '8123',
      eventType: 'charge.success',
      reference: 'commerce-ref-1',
      paymentStatus: 'succeeded',
      payloadSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      providerMetadata: expect.objectContaining({ provider_environment: 'sandbox' })
    }));
  });

  it('rejects invalid signatures before parsing or enqueueing', async () => {
    const response = await POST(signedRequest(
      JSON.stringify({ event: 'charge.success', data: { id: 1, reference: 'ref' } }),
      { 'Paystack-Signature': 't=1,v1=whk_route_test:bad' }
    ));

    expect(response.status).toBe(401);
    expect(enqueueCommerceSubscriptionWebhook).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON even when the raw bytes are correctly signed', async () => {
    const response = await POST(signedRequest('{not-json'));

    expect(response.status).toBe(400);
    expect(enqueueCommerceSubscriptionWebhook).not.toHaveBeenCalled();
  });

  it('acknowledges unsupported event types without queueing them', async () => {
    const response = await POST(signedRequest(JSON.stringify({ event: 'customer.created', data: {} })));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, ignored: true });
    expect(enqueueCommerceSubscriptionWebhook).not.toHaveBeenCalled();
  });

  it('returns 503 when durable enqueue fails so Paystack can retry', async () => {
    enqueueCommerceSubscriptionWebhook.mockRejectedValue(new Error('queue unavailable'));
    const body = JSON.stringify({
      event: 'charge.success',
      data: { id: 8124, reference: 'commerce-ref-2' }
    });

    const response = await POST(signedRequest(body));

    expect(response.status).toBe(503);
    expect(enqueueCommerceSubscriptionWebhook).toHaveBeenCalledOnce();
  });

  it('rejects incomplete supported payment events', async () => {
    const response = await POST(signedRequest(JSON.stringify({
      event: 'charge.success',
      data: { id: 8125 }
    })));

    expect(response.status).toBe(400);
    expect(enqueueCommerceSubscriptionWebhook).not.toHaveBeenCalled();
  });
});
