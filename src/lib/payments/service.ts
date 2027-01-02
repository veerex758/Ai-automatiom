import 'server-only';
import { getCommerceSupabaseAdminSecret } from '@/lib/supabase/admin-config';

import { createClient } from '@supabase/supabase-js';
import { getCommerceSupabasePublicConfig } from '@/lib/supabase/config';

export function createCommercePaymentService() {
  const config = getCommerceSupabasePublicConfig();
  const secret = getCommerceSupabaseAdminSecret();
  if (!config || !secret) throw new Error('Commerce payment service credentials are not configured.');

  return createClient(config.url, secret, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { 'X-Client-Info': 'commerce-payment-webhook' } }
  });
}

export async function enqueueCommercePaymentWebhook(input: {
  provider: 'paystack' | 'flutterwave';
  eventId: string;
  transactionId: string;
  eventType: string;
  reference: string;
  paymentStatus: 'succeeded' | 'failed';
  payloadSha256: string;
}) {
  return enqueueCommerceSubscriptionWebhook({ ...input, providerMetadata: {} });
}

export async function enqueueCommerceSubscriptionWebhook(input: {
  provider: 'paystack' | 'flutterwave';
  eventId: string;
  transactionId: string;
  eventType: string;
  reference: string;
  paymentStatus: 'succeeded' | 'failed';
  payloadSha256: string;
  providerMetadata: {
    provider_environment?: 'sandbox' | 'production';
    provider_plan_id?: string;
    provider_subscription_id?: string;
    provider_customer_id?: string;
    provider_customer_email_sha256?: string;
    provider_customer_email?: string;
    paid_at?: string;
    next_payment_at?: string;
  };
}) {
  const supabase = createCommercePaymentService();
  const { data, error } = await supabase.rpc('enqueue_commerce_subscription_webhook', {
    p_provider: input.provider,
    p_event_id: input.eventId,
    p_transaction_id: input.transactionId,
    p_event_type: input.eventType,
    p_reference: input.reference,
    p_payment_status: input.paymentStatus,
    p_payload_sha256: input.payloadSha256,
    p_provider_metadata: input.providerMetadata
  });
  if (error || !data) throw new Error('Payment webhook could not be durably queued.');
  return data as { queued: boolean; duplicate: boolean; event_id: string };
}

export async function recordCommerceSubscriptionProviderLifecycleEvent(input: {
  provider: 'paystack' | 'flutterwave';
  providerEnvironment: 'sandbox' | 'production';
  eventId: string;
  eventType: string;
  providerSubscriptionId?: string | null;
  providerPlanId?: string | null;
  providerCustomerId?: string | null;
  providerCustomerEmail?: string | null;
  nextPaymentAt?: string | null;
}) {
  const supabase = createCommercePaymentService();
  const { data, error } = await supabase.rpc('record_commerce_subscription_provider_lifecycle_event', {
    p_provider: input.provider,
    p_provider_environment: input.providerEnvironment,
    p_event_id: input.eventId,
    p_event_type: input.eventType,
    p_provider_subscription_id: input.providerSubscriptionId ?? null,
    p_provider_plan_id: input.providerPlanId ?? null,
    p_provider_customer_id: input.providerCustomerId ?? null,
    p_provider_customer_email: input.providerCustomerEmail ?? null,
    p_next_payment_at: input.nextPaymentAt ?? null
  });
  if (error || data !== true) throw new Error('Recurring provider lifecycle event could not be reconciled to one Commerce subscription.');
  return true;
}

export async function recordCommerceIntegrationWebhook(input: {
  provider: 'paystack' | 'flutterwave';
  reference: string;
  transactionId: string;
}) {
  const supabase = createCommercePaymentService();
  const { data, error } = await supabase.rpc('record_commerce_integration_webhook', {
    p_provider: input.provider,
    p_provider_reference: input.reference,
    p_transaction_id: input.transactionId
  });
  if (error) throw new Error('Sandbox webhook evidence could not be stored.');
  return data === true;
}
