export type ExpectedGatewayPayment = {
  reference: string;
  eventId: string;
  amountMinor: number;
  currency: string;
  paymentStatus: 'succeeded' | 'failed';
};

type ProviderResponse = {
  status?: boolean | string;
  data?: { id?: unknown; reference?: unknown; tx_ref?: unknown; status?: unknown; amount?: unknown; currency?: unknown };
};

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function amountToMinorUnits(value: unknown): number | null {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value : '';
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const minor = BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? '').padEnd(2, '0'));
  return minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
}

function matchesExpected(data: ProviderResponse['data'], expected: ExpectedGatewayPayment, normalizedStatus: 'succeeded' | 'failed' | null, amountMinor: number | null) {
  return Boolean(data
    && String(data.id ?? '') === expected.eventId
    && amountMinor === expected.amountMinor
    && String(data.currency ?? '').toUpperCase() === expected.currency
    && normalizedStatus === expected.paymentStatus);
}

export async function verifyPaystackTransaction(expected: ExpectedGatewayPayment, secret: string, fetcher: Fetcher = fetch): Promise<boolean> {
  if (!secret.trim() || expected.amountMinor < 0 || !Number.isSafeInteger(expected.amountMinor)
    || !/^[A-Z]{3}$/.test(expected.currency.toUpperCase()) || !expected.reference || !expected.eventId) {
    throw new Error('Invalid stored Paystack verification expectation.');
  }
  const response = await fetcher(
    `https://api.paystack.co/transaction/verify/${encodeURIComponent(expected.reference)}`,
    { method: 'GET', headers: { Authorization: `Bearer ${secret}` }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) }
  );
  if (!response.ok) throw new Error('Paystack verification request failed.');
  const result = await response.json() as ProviderResponse;
  const data = result.data;
  const providerStatus = String(data?.status ?? '').toLowerCase();
  const normalizedStatus = providerStatus === 'success' ? 'succeeded' : providerStatus === 'failed' ? 'failed' : null;
  const amountMinor = typeof data?.amount === 'number' && Number.isSafeInteger(data.amount) ? data.amount : null;
  return result.status === true && String(data?.reference ?? '') === expected.reference
    && matchesExpected(data, expected, normalizedStatus, amountMinor);
}

export async function verifyFlutterwaveTransaction(expected: ExpectedGatewayPayment, secret: string, fetcher: Fetcher = fetch): Promise<boolean> {
  if (!secret.trim() || expected.amountMinor < 0 || !Number.isSafeInteger(expected.amountMinor)
    || !/^[A-Z]{3}$/.test(expected.currency.toUpperCase()) || !expected.reference || !expected.eventId) {
    throw new Error('Invalid stored Flutterwave verification expectation.');
  }
  const response = await fetcher(
    `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(expected.reference)}`,
    { method: 'GET', headers: { Authorization: `Bearer ${secret}` }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) }
  );
  if (!response.ok) throw new Error('Flutterwave verification request failed.');
  const result = await response.json() as ProviderResponse;
  const data = result.data;
  const providerStatus = String(data?.status ?? '').toLowerCase();
  const normalizedStatus = providerStatus === 'successful' || providerStatus === 'succeeded' ? 'succeeded'
    : providerStatus === 'failed' ? 'failed' : null;
  const amountMinor = amountToMinorUnits(data?.amount);
  return result.status === 'success' && String(data?.tx_ref ?? '') === expected.reference
    && matchesExpected(data, expected, normalizedStatus, amountMinor);
}
