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

const webhookSecret = 'commerce-flutterwave-route-test-secret';

function signedRequest(body: string, secret = webhookSecret) {
  return new Request('https://commerce-preview.example/api/webhooks/flutterwave', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'verif-hash': secret
    },
    body
  });
}

describe('POST /api/webhooks/flutterwave', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    recordCommerceIntegrationWebhook.mockResolvedValue(true);
    process.env.FLUTTERWAVE_WEBHOOK_SECRET_HASH = webhookSecret;
    process.env.COMMERCE_PAYMENT_ENVIRONMENT = 'sandbox';
    delete process.env.FLUTTERWAVE_SANDBOX_WEBHOOK_SECRET_HASH;
    process.env.COMMERCE_PAYMENT_ENVIRONMENT = 'sandbox';
    enqueueCommerceSubscriptionWebhook.mockResolvedValue({ queued: true, duplicate: false, event_id: 'event-id' });
    recordCommerceSubscriptionProviderLifecycleEvent.mockResolvedValue(true);
  });

  it('verifies the configured webhook hash and durably enqueues a successful payment', async () => {
    enqueueCommerceSubscriptionWebhook.mockResolvedValue(undefined);
    const body = JSON.stringify({
      id: 'event-123',
      event: 'charge.completed',
      data: { id: 8123, tx_ref: 'commerce-flw-ref-1', status: 'successful' }
    });

    const response = await POST(signedRequest(body));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, queued: true });
    expect(recordCommerceIntegrationWebhook).toHaveBeenCalledWith({
      provider: 'flutterwave',
      reference: 'commerce-flw-ref-1',
      transactionId: '8123'
    });
    expect(enqueueCommerceSubscriptionWebhook).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'flutterwave',
      eventId: 'event-123',
      transactionId: '8123',
      eventType: 'charge.completed',
      reference: 'commerce-flw-ref-1',
      paymentStatus: 'succeeded',
      payloadSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      providerMetadata: expect.objectContaining({ provider_environment: 'sandbox' })
    }));
  });

  it('rejects an incorrect webhook hash before parsing or enqueueing', async () => {
    const response = await POST(signedRequest(
      JSON.stringify({ event: 'charge.completed', data: { id: 8124, tx_ref: 'commerce-flw-ref-2', status: 'successful' } }),
      'incorrect-secret'
    ));

    expect(response.status).toBe(401);
    expect(enqueueCommerceSubscriptionWebhook).not.toHaveBeenCalled();
    expect(recordCommerceIntegrationWebhook).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON even when the configured hash is present', async () => {
    const response = await POST(signedRequest('{not-json'));

    expect(response.status).toBe(400);
    expect(enqueueCommerceSubscriptionWebhook).not.toHaveBeenCalled();
  });

  it('acknowledges unsupported payment statuses without queueing them', async () => {
    const response = await POST(signedRequest(JSON.stringify({
      event: 'charge.completed',
      data: { id: 8125, tx_ref: 'commerce-flw-ref-3', status: 'pending' }
    })));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, ignored: true });
    expect(enqueueCommerceSubscriptionWebhook).not.toHaveBeenCalled();
  });

  it('rejects incomplete supported payment events', async () => {
    const response = await POST(signedRequest(JSON.stringify({
      event: 'charge.completed',
      data: { id: 8126, status: 'successful' }
    })));

    expect(response.status).toBe(400);
    expect(enqueueCommerceSubscriptionWebhook).not.toHaveBeenCalled();
  });

  it('returns 503 when durable enqueue fails so Flutterwave can retry', async () => {
    enqueueCommerceSubscriptionWebhook.mockRejectedValue(new Error('queue unavailable'));
    const body = JSON.stringify({
      event: 'charge.completed',
      data: { id: 8127, tx_ref: 'commerce-flw-ref-4', status: 'successful' }
    });

    const response = await POST(signedRequest(body));

    expect(response.status).toBe(503);
    expect(enqueueCommerceSubscriptionWebhook).toHaveBeenCalledOnce();
  });
});
