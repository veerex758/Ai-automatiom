import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { isCommercePaymentWorkerEnabled } from '@/lib/payments/config';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('commerce payment worker activation gate', () => {
  it('defaults to disabled when the environment flag is unset', () => {
    delete process.env.COMMERCE_PAYMENT_WORKER_ENABLED;

    expect(isCommercePaymentWorkerEnabled()).toBe(false);
  });

  it('requires the exact true value to enable payment initiation', () => {
    vi.stubEnv('COMMERCE_PAYMENT_WORKER_ENABLED', 'false');
    expect(isCommercePaymentWorkerEnabled()).toBe(false);

    vi.stubEnv('COMMERCE_PAYMENT_WORKER_ENABLED', 'TRUE');
    expect(isCommercePaymentWorkerEnabled()).toBe(false);

    vi.stubEnv('COMMERCE_PAYMENT_WORKER_ENABLED', 'true');
    expect(isCommercePaymentWorkerEnabled()).toBe(true);
  });
});
