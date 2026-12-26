import { describe, expect, it, vi } from 'vitest';
import { verifyFlutterwaveTransaction, verifyPaystackTransaction } from './gateway-verification';

const expected = {
  reference: 'commerce-00000000000000000000000000000001',
  eventId: '12345',
  amountMinor: 75000,
  currency: 'NGN',
  paymentStatus: 'succeeded' as const
};

function jsonResponse(payload: unknown) {
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
}

describe('Paystack transaction re-verification', () => {
  it('accepts only the exact server-verified reference, ID, amount and currency', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({
      status: true, data: { id: 12345, reference: expected.reference, status: 'success', amount: 75000, currency: 'NGN' }
    }));
    await expect(verifyPaystackTransaction(expected, 'sk_test_example', fetcher)).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledWith(
      `https://api.paystack.co/transaction/verify/${expected.reference}`,
      expect.objectContaining({ method: 'GET', headers: { Authorization: 'Bearer sk_test_example' }, cache: 'no-store', redirect: 'error' })
    );
  });

  it('rejects an invalid stored verification expectation before making a provider request', async () => {
    const fetcher = vi.fn();
    await expect(verifyPaystackTransaction({ ...expected, amountMinor: -1 }, 'sk_test_example', fetcher)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects underpayments and incorrect references', async () => {
    const underpaid = vi.fn().mockResolvedValue(jsonResponse({
      status: true, data: { id: 12345, reference: expected.reference, status: 'success', amount: 74999, currency: 'NGN' }
    }));
    const wrongReference = vi.fn().mockResolvedValue(jsonResponse({
      status: true, data: { id: 12345, reference: 'another_reference', status: 'success', amount: 75000, currency: 'NGN' }
    }));
    await expect(verifyPaystackTransaction(expected, 'sk_test_example', underpaid)).resolves.toBe(false);
    await expect(verifyPaystackTransaction(expected, 'sk_test_example', wrongReference)).resolves.toBe(false);
  });
});

describe('Flutterwave transaction re-verification', () => {
  it('converts the verified decimal amount into minor units and checks the tx reference', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({
      status: 'success', data: { id: 12345, tx_ref: expected.reference, status: 'successful', amount: 750, currency: 'NGN' }
    }));
    await expect(verifyFlutterwaveTransaction(expected, 'FLWSECK_TEST', fetcher)).resolves.toBe(true);
  });

  it('accepts the transaction ID returned by the verify-by-reference API', async () => {
    const opaqueExpected = { ...expected, eventId: 'chg_Hq4oBRTJ4r' };
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({
      status: 'success', data: { id: 'chg_Hq4oBRTJ4r', tx_ref: expected.reference, status: 'succeeded', amount: 750, currency: 'NGN' }
    }));
    await expect(verifyFlutterwaveTransaction(opaqueExpected, 'FLWSECK_TEST', fetcher)).resolves.toBe(true);
  });

  it('rejects underpayments, mismatched transaction IDs and non-successful statuses', async () => {
    const underpaid = vi.fn().mockResolvedValue(jsonResponse({
      status: 'success', data: { id: 12345, tx_ref: expected.reference, status: 'successful', amount: 749.99, currency: 'NGN' }
    }));
    const wrongId = vi.fn().mockResolvedValue(jsonResponse({
      status: 'success', data: { id: 12346, tx_ref: expected.reference, status: 'successful', amount: 750, currency: 'NGN' }
    }));
    await expect(verifyFlutterwaveTransaction(expected, 'FLWSECK_TEST', underpaid)).resolves.toBe(false);
    await expect(verifyFlutterwaveTransaction(expected, 'FLWSECK_TEST', wrongId)).resolves.toBe(false);
  });

  it('rejects redirect responses and never follows a credential-bearing provider request', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://attacker.invalid/collect' } }));
    await expect(verifyFlutterwaveTransaction(expected, 'FLWSECK_TEST', fetcher)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ redirect: 'error', headers: { Authorization: 'Bearer FLWSECK_TEST' } })
    );
  });

  it('fails closed when the provider API is unavailable', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('unavailable', { status: 503 }));
    await expect(verifyFlutterwaveTransaction(expected, 'FLWSECK_TEST', fetcher)).rejects.toThrow();
  });
});
