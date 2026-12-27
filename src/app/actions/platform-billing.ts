'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { getConfiguredPaymentProviderSecret, isCommercePaymentWorkerEnabled } from '@/lib/payments/config';
import { getCommerceSiteUrl } from '@/lib/site-url';

function value(formData: FormData, key: string) {
  return String(formData.get(key) ?? '').trim();
}

function ownerOrAdmin(role: string) {
  return role === 'owner' || role === 'admin';
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input);
}

function safeProviderCheckoutUrl(provider: string, input: unknown): string | null {
  if (typeof input !== 'string') return null;
  try {
    const url = new URL(input);
    if (url.protocol !== 'https:') return null;
    const host = url.hostname.toLowerCase();
    if (provider === 'paystack' && (host === 'paystack.com' || host.endsWith('.paystack.com'))) return url.toString();
    if (provider === 'flutterwave' && (host === 'flutterwave.com' || host.endsWith('.flutterwave.com'))) return url.toString();
    return null;
  } catch {
    return null;
  }
}

export async function startSubscriptionTrialAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!ownerOrAdmin(role)) redirect('/billing?error=permission');
  const plan = value(formData, 'plan_code');
  if (!['starter', 'growth', 'pro'].includes(plan)) redirect('/billing?error=invalid');
  const { error } = await supabase.rpc('start_commerce_subscription_trial', {
    p_workspace_id: workspace.id,
    p_plan_code: plan
  });
  if (error) redirect('/billing?error=' + (error.code === '23505' ? 'trial_used' : 'trial_failed'));
  revalidatePath('/billing');
  revalidatePath('/dashboard');
  redirect('/billing?trial_started=1');
}

export async function cancelSubscriptionTrialAction() {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!ownerOrAdmin(role)) redirect('/billing?error=permission');
  const { error } = await supabase.rpc('cancel_commerce_subscription_trial', {
    p_workspace_id: workspace.id
  });
  if (error) redirect('/billing?error=trial_cancel_failed');
  revalidatePath('/billing');
  revalidatePath('/dashboard');
  redirect('/billing?trial_cancelled=1');
}

export async function startSubscriptionCheckoutAction(formData: FormData) {
  const { supabase, workspace, role, user } = await getMerchantContext();
  if (!ownerOrAdmin(role)) redirect('/billing?error=permission');

  const plan = value(formData, 'plan_code');
  const interval = value(formData, 'billing_interval');
  const provider = value(formData, 'provider');
  const environment = process.env.COMMERCE_PAYMENT_ENVIRONMENT;
  if (!['starter', 'growth', 'pro'].includes(plan)
    || !['monthly', 'annual'].includes(interval)
    || !['paystack', 'flutterwave'].includes(provider)) {
    redirect('/billing?error=invalid');
  }
  if (!isCommercePaymentWorkerEnabled() || (environment !== 'sandbox' && environment !== 'production')) {
    redirect('/billing?error=payments_unavailable');
  }
  const secret = getConfiguredPaymentProviderSecret(provider as 'paystack' | 'flutterwave');
  if (!secret) redirect('/billing?error=provider_unconfigured');
  if (!user.email) redirect('/billing?error=email_required');

  const reference = 'commerce_sub_' + randomUUID().replaceAll('-', '');
  const { data, error } = await supabase.rpc('create_commerce_subscription_checkout', {
    p_workspace_id: workspace.id,
    p_plan_code: plan,
    p_billing_interval: interval,
    p_provider: provider,
    p_provider_reference: reference,
    p_provider_environment: environment
  });
  if (error || !isRecord(data)) redirect('/billing?error=checkout_create');

  const expectedReference = typeof data.provider_reference === 'string' ? data.provider_reference : '';
  const attemptId = typeof data.payment_attempt_id === 'string' ? data.payment_attempt_id : '';
  const amount = Number(data.amount_minor);
  const currency = typeof data.currency === 'string' ? data.currency : '';
  if (expectedReference !== reference || !attemptId || !Number.isSafeInteger(amount) || amount <= 0 || !/^[A-Z]{3}$/.test(currency)) {
    redirect('/billing?error=checkout_create');
  }

  const callback = new URL('/billing/return', getCommerceSiteUrl());
  callback.searchParams.set('reference', reference);
  let response: Response;
  let result: unknown;
  try {
    response = await fetch(
      provider === 'paystack' ? 'https://api.paystack.co/transaction/initialize' : 'https://api.flutterwave.com/v3/payments',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
        body: JSON.stringify(provider === 'paystack'
          ? { email: user.email, amount, currency, reference, callback_url: callback.toString(), metadata: { commerce_subscription_attempt_id: attemptId, workspace_id: workspace.id } }
          : { tx_ref: reference, amount: (amount / 100).toFixed(2), currency, redirect_url: callback.toString(), customer: { email: user.email }, meta: { commerce_subscription_attempt_id: attemptId, workspace_id: workspace.id } }),
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(15000)
      }
    );
    result = await response.json();
  } catch {
    // A timeout or unreadable response is ambiguous. Leave the attempt pending
    // so the worker can reconcile it by its immutable provider reference.
    redirect('/billing?pending=1');
  }

  const envelope = isRecord(result) ? result : {};
  const payload = isRecord(envelope.data) ? envelope.data : {};
  const providerAccepted = response.ok && (provider === 'paystack' ? envelope.status === true : envelope.status === 'success');
  const returnedReference = provider === 'paystack' ? payload.reference : payload.tx_ref;
  const checkoutUrl = safeProviderCheckoutUrl(provider, provider === 'paystack' ? payload.authorization_url : payload.link);

  if (!providerAccepted) {
    try {
      const admin = createCommerceAdminClient();
      await admin.rpc('fail_commerce_subscription_payment_initialization', {
        p_payment_attempt_id: attemptId,
        p_error_code: 'provider_initialization_rejected'
      });
    } catch {
      // Do not claim the failed attempt was persisted; keep it visible for review.
    }
    redirect('/billing?error=provider_rejected');
  }
  if (returnedReference !== reference || !checkoutUrl) {
    // Provider may have created a transaction but returned unexpected data.
    // Do not fail or replace the pending attempt; provider reconciliation is safer.
    redirect('/billing?pending=1');
  }

  redirect(checkoutUrl);
}

export async function acknowledgeSubscriptionPaymentReturnAction(formData: FormData) {
  // A browser return is informational only. The payment worker and provider API
  // verification, not the redirect query string, determine the subscription state.
  const reference = value(formData, 'reference');
  if (!/^commerce_sub_[0-9a-f]{32}$/.test(reference)) redirect('/billing?error=invalid_return');
  redirect('/billing?pending=1');
}
