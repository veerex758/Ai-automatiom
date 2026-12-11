import 'server-only';

import { createClient } from '@supabase/supabase-js';

export function createCommercePaymentService() {
  const url = process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_URL;
  const secret = process.env.COMMERCE_SUPABASE_SECRET_KEY;

  if (!url || !secret) {
    throw new Error('Commerce payment service credentials are not configured.');
  }

  return createClient(url, secret, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { 'X-Client-Info': 'commerce-payment-webhook' } }
  });
}

export async function applyVerifiedPayment(input: {
  provider: 'paystack' | 'flutterwave';
  eventId: string;
  reference: string;
  paymentStatus: 'succeeded' | 'failed';
  amountMinor: number;
  currency: string;
  payloadSha256: string;
}) {
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor < 0 || !/^[A-Z]{3}$/.test(input.currency)) {
    throw new Error('Invalid gateway amount or currency.');
  }

  const supabase = createCommercePaymentService();
  const { data, error } = await supabase.rpc('process_commerce_payment_webhook', {
    p_provider: input.provider,
    p_event_id: input.eventId,
    p_reference: input.reference,
    p_payment_status: input.paymentStatus,
    p_amount_minor: input.amountMinor,
    p_currency: input.currency,
    p_payload_sha256: input.payloadSha256
  });

  if (error) {
    throw new Error('Verified payment event could not be saved.');
  }

  return data === true;
}
