import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const state = {
    jobs: [] as Array<{
      id: string; workspace_id: string; order_id: string; shipment_id: string | null;
      notification_type: string; attempts: number;
    }>,
    order: null as { order_number: string; public_token: string; payment_status: string } | null,
    address: null as { phone: string; transactional_sms_opt_in: boolean } | null,
    queryErrors: {} as Record<string, unknown>,
    rpc: vi.fn(),
    from: vi.fn()
  };

  type MockQueryContract = {
    select: () => MockQuery;
    eq: () => MockQuery;
    maybeSingle: () => Promise<{ data: unknown; error: unknown }>;
  };
  class MockQuery implements MockQueryContract {
    constructor(private readonly table: string) {}
    select(): MockQuery { return this; }
    eq(): MockQuery { return this; }
    async maybeSingle(): Promise<{ data: unknown; error: unknown }> {
      return {
        data: this.table === 'commerce_orders' ? state.order : state.address,
        error: state.queryErrors[this.table] ?? null
      };
    }
  }
  state.from.mockImplementation((table: string) => new MockQuery(table));

  state.rpc.mockImplementation(async (name: string) => {
    if (name === 'claim_commerce_transactional_notifications') return { data: state.jobs, error: null };
    if (name === 'complete_commerce_transactional_notification') return { data: true, error: null };
    if (name === 'suppress_commerce_transactional_notification') return { data: true, error: null };
    if (name === 'fail_commerce_transactional_notification') return { data: 'retry', error: null };
    return { data: null, error: null };
  });

  return state;
});

vi.mock('@/lib/supabase/admin', () => ({
  createCommerceAdminClient: () => ({ from: mocks.from, rpc: mocks.rpc })
}));
vi.mock('@/lib/site-url', () => ({
  getCommerceSiteUrl: () => 'https://commerce.example.test'
}));

import { GET } from './route';

const job = {
  id: '11111111-1111-4111-8111-111111111111',
  workspace_id: '22222222-2222-4222-8222-222222222222',
  order_id: '33333333-3333-4333-8333-333333333333',
  shipment_id: null,
  notification_type: 'payment_confirmed',
  attempts: 1
};

function request(authorization = 'Bearer cron-test-secret') {
  return new Request('https://commerce.example.test/api/cron/commerce-notifications', {
    headers: { authorization }
  });
}

describe('transactional SMS notification worker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CRON_SECRET', 'cron-test-secret');
    vi.stubEnv('TERMII_API_KEY', 'termii-test-key');
    vi.stubEnv('TERMII_BASE_URL', 'https://v4.api.termii.com');
    vi.stubEnv('TERMII_SENDER_ID', 'COMMERCE');
    mocks.jobs = [job];
    mocks.order = { order_number: 'P3-ORDER-001', public_token: 'a'.repeat(32), payment_status: 'paid' };
    mocks.address = { phone: '+2348012345678', transactional_sms_opt_in: true };
    mocks.queryErrors = {};
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('does not claim jobs until an approved sender ID is configured', async () => {
    vi.stubEnv('TERMII_SENDER_ID', '');
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, provider_configured: false, claimed: 0, sent: 0 });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('requires the exact cron bearer secret', async () => {
    const response = await GET(request('Bearer wrong-secret'));
    expect(response.status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('marks a notification sent only after Termii returns an accepted message ID', async () => {
    const send = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://v4.api.termii.com/api/sms/send');
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body).toMatchObject({
        api_key: 'termii-test-key',
        to: '2348012345678',
        from: 'COMMERCE',
        channel: 'dnd'
      });
      expect(body.sms).toContain('P3-ORDER-001');
      expect(body.sms).toContain('https://commerce.example.test/order-status/' + 'a'.repeat(32));
      return new Response(JSON.stringify({
        message_id: 'termii-message-accepted-001',
        message: 'Successfully Sent'
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', send);

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, provider_configured: true, claimed: 1, sent: 1, retried: 0 });
    expect(mocks.rpc).toHaveBeenCalledWith('complete_commerce_transactional_notification', {
      p_id: job.id,
      p_worker_id: expect.stringMatching(/^commerce-notify-/),
      p_provider_message_id: 'termii-message-accepted-001'
    });
    expect(mocks.rpc).not.toHaveBeenCalledWith('fail_commerce_transactional_notification', expect.anything());
  });

  it('retries provider responses that do not contain an accepted message ID', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      message_id: 'not-accepted',
      message: 'Invalid sender'
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ claimed: 1, sent: 0, retried: 1 });
    expect(mocks.rpc).toHaveBeenCalledWith('fail_commerce_transactional_notification', {
      p_id: job.id,
      p_worker_id: expect.stringMatching(/^commerce-notify-/),
      p_error_code: 'termii_rejected'
    });
    expect(mocks.rpc).not.toHaveBeenCalledWith('complete_commerce_transactional_notification', expect.anything());
  });

  it('suppresses a queued notification after the customer withdraws consent', async () => {
    mocks.address = { phone: '+2348012345678', transactional_sms_opt_in: false };
    const send = vi.fn();
    vi.stubGlobal('fetch', send);

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ claimed: 1, sent: 0, suppressed: 1 });
    expect(send).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith('suppress_commerce_transactional_notification', {
      p_id: job.id,
      p_worker_id: expect.stringMatching(/^commerce-notify-/),
      p_reason: 'customer_opted_out'
    });
  });

  it('does not send when the order is no longer paid', async () => {
    mocks.order = { ...mocks.order!, payment_status: 'pending' };
    const send = vi.fn();
    vi.stubGlobal('fetch', send);

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ claimed: 1, sent: 0, retried: 1 });
    expect(send).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith('fail_commerce_transactional_notification', {
      p_id: job.id,
      p_worker_id: expect.stringMatching(/^commerce-notify-/),
      p_error_code: 'order_unavailable'
    });
  });
});
