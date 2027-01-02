'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { getConfiguredPaymentProviderSecret, isCommercePaymentWorkerEnabled } from '@/lib/payments/config';
import { getCommerceSiteUrl } from '@/lib/site-url';

type Provider = 'paystack' | 'flutterwave';
type Environment = 'sandbox' | 'production';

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

async function createProviderRecurringPlan(input: {
  admin: ReturnType<typeof createCommerceAdminClient>;
  workspaceId: string;
  planCode: string;
  interval: 'monthly' | 'annual';
  provider: Provider;
  environment: Environment;
  amountMinor: number;
  currency: string;
  secret: string;
}) {
  const { admin, workspaceId, planCode, interval, provider, environment, amountMinor, currency, secret } = input;
  const { data: reservation, error: reserveError } = await admin.rpc('reserve_commerce_subscription_provider_plan', {
    p_workspace_id: workspaceId,
    p_plan_code: planCode,
    p_billing_interval: interval,
    p_provider: provider,
    p_provider_environment: environment,
    p_amount_minor: amountMinor,
    p_currency: currency
  });
  if (reserveError || !isRecord(reservation)) return { error: 'plan_setup' } as const;

  const status = String(reservation.status ?? '');
  if (status === 'ready' && typeof reservation.provider_plan_id === 'string') {
    return { providerPlanId: reservation.provider_plan_id } as const;
  }
  if (status === 'in_progress') return { error: 'plan_setup_pending' } as const;
  if (status === 'needs_review') return { error: 'plan_setup_review' } as const;
  if (status !== 'provision' || typeof reservation.row_id !== 'string' || typeof reservation.reservation_token !== 'string') {
    return { error: 'plan_setup' } as const;
  }

  const planName = `Commerce ${workspaceId.slice(0, 8)} ${planCode} ${interval}`;
  try {
    const response = await fetch(
      provider === 'paystack' ? 'https://api.paystack.co/plan' : 'https://api.flutterwave.com/v3/payment-plans',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
        body: JSON.stringify(provider === 'paystack'
          ? {
              name: planName,
              interval: interval === 'annual' ? 'annually' : 'monthly',
              amount: amountMinor,
              currency,
              invoice_limit: 0
            }
          : {
              name: planName,
              interval: interval === 'annual' ? 'yearly' : 'monthly',
              amount: amountMinor / 100,
              currency
            }),
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(15000)
      }
    );
    const envelope: unknown = await response.json();
    const payload = isRecord(envelope) && isRecord(envelope.data) ? envelope.data : {};
    const accepted = response.ok && (provider === 'paystack'
      ? isRecord(envelope) && envelope.status === true
      : isRecord(envelope) && envelope.status === 'success');
    const providerPlanId = provider === 'paystack'
      ? String(payload.plan_code ?? '')
      : String(payload.id ?? '');
    const providerPlanIdValid = provider === 'paystack'
      ? /^PLN_[A-Za-z0-9_-]+$/.test(providerPlanId)
      : /^\d+$/.test(providerPlanId);
    const amountMatches = provider === 'paystack'
      ? Number(payload.amount) === amountMinor
      : Math.round(Number(payload.amount) * 100) === amountMinor;
    const currencyMatches = String(payload.currency ?? currency).toUpperCase() === currency;
    if (!accepted || !providerPlanIdValid || providerPlanId.length > 180 || !amountMatches || !currencyMatches) {
      await admin.rpc('fail_commerce_subscription_provider_plan', {
        p_row_id: reservation.row_id,
        p_reservation_token: reservation.reservation_token,
        p_error_code: 'provider_plan_create_rejected'
      });
      return { error: 'plan_setup' } as const;
    }

    const { data: completed, error: completeError } = await admin.rpc('complete_commerce_subscription_provider_plan', {
      p_row_id: reservation.row_id,
      p_reservation_token: reservation.reservation_token,
      p_provider_plan_id: providerPlanId
    });
    if (completeError || completed !== true) return { error: 'plan_setup_review' } as const;
    return { providerPlanId } as const;
  } catch {
    // A timeout is ambiguous: the provider may have created the plan. The
    // reservation is deliberately not reset, so a retry cannot create a duplicate.
    await admin.rpc('fail_commerce_subscription_provider_plan', {
      p_row_id: reservation.row_id,
      p_reservation_token: reservation.reservation_token,
      p_error_code: 'provider_plan_create_outcome_ambiguous'
    });
    return { error: 'plan_setup_review' } as const;
  }
}

async function providerContractForWorkspace(workspaceId: string) {
  const admin = createCommerceAdminClient();
  const live = await admin.from('commerce_subscription_provider_contracts')
    .select('id,provider,provider_environment,provider_plan_id,provider_subscription_id,status,amount_minor,currency')
    .eq('workspace_id', workspaceId)
    .in('status', ['pending', 'active', 'past_due', 'cancel_at_period_end'])
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (live.error) throw new Error('Subscription provider contract could not be read.');
  if (live.data) return live.data;

  const cancelled = await admin.from('commerce_subscription_provider_contracts')
    .select('id,provider,provider_environment,provider_plan_id,provider_subscription_id,status,amount_minor,currency')
    .eq('workspace_id', workspaceId)
    .eq('status', 'cancelled')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (cancelled.error) throw new Error('Subscription provider contract could not be read.');
  return cancelled.data;
}

async function getProviderContractForAction(supabase: Awaited<ReturnType<typeof getMerchantContext>>['supabase'], workspaceId: string) {
  const { data, error } = await supabase.rpc('get_commerce_subscription_provider_contract', {
    p_workspace_id: workspaceId
  });
  if (error) throw new Error('Subscription provider details are not available.');
  return isRecord(data) ? data : null;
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
  const provider = value(formData, 'provider') as Provider;
  const environment = process.env.COMMERCE_PAYMENT_ENVIRONMENT;
  if (!['starter', 'growth', 'pro'].includes(plan)
    || !['monthly', 'annual'].includes(interval)
    || !['paystack', 'flutterwave'].includes(provider)) {
    redirect('/billing?error=invalid');
  }
  if (!isCommercePaymentWorkerEnabled() || (environment !== 'sandbox' && environment !== 'production')) {
    redirect('/billing?error=payments_unavailable');
  }
  const secret = getConfiguredPaymentProviderSecret(provider);
  if (!secret) redirect('/billing?error=provider_unconfigured');
  if (!user.email) redirect('/billing?error=email_required');

  const admin = createCommerceAdminClient();
  let existingContract: Awaited<ReturnType<typeof providerContractForWorkspace>>;
  try {
    existingContract = await providerContractForWorkspace(workspace.id);
  } catch {
    redirect('/billing?error=subscription_status_unavailable');
  }

  let recurringPlanId: string | null = null;
  let prepareEndedSubscription = false;
  let needsNewProviderPlan = !existingContract;

  if (existingContract) {
    if (existingContract.status === 'active') redirect('/billing?error=subscription_already_active');
    if (existingContract.status === 'pending') redirect('/billing?error=subscription_setup_pending');
    if (existingContract.status === 'past_due') {
      if (existingContract.provider === 'flutterwave') redirect('/billing?error=provider_retries_in_progress');
      redirect('/billing?error=payment_method_update_required');
    }
    if (['cancel_at_period_end', 'cancelled'].includes(existingContract.status)) {
      const { data: previousSubscription, error: previousSubscriptionError } = await supabase.from('commerce_subscriptions')
        .select('status,current_period_end,cancel_at_period_end,cancelled_at')
        .eq('workspace_id', workspace.id)
        .maybeSingle();
      const expiredFreeSubscription = previousSubscription?.status === 'free'
        && previousSubscription.current_period_end === null
        && previousSubscription.cancel_at_period_end === false
        && Boolean(previousSubscription.cancelled_at);
      const expiredProviderCancelledSubscription = previousSubscription?.status === 'past_due'
        && Boolean(previousSubscription.current_period_end)
        && new Date(previousSubscription.current_period_end).getTime() < Date.now()
        && ['cancelled','cancel_at_period_end'].includes(existingContract.status);
      if (previousSubscriptionError || (!expiredFreeSubscription && !expiredProviderCancelledSubscription)) {
        redirect('/billing?error=subscription_cancel_scheduled');
      }
      // The lifecycle worker has ended the old paid period. A new provider plan
      // is allowed only after the DB RPC confirms no old provider subscription is live.
      prepareEndedSubscription = true;
      needsNewProviderPlan = true;
    } else {
      redirect('/billing?error=subscription_status_unavailable');
    }
  }

  if (needsNewProviderPlan) {
    const { data: planRow, error: planError } = await supabase.from('commerce_subscription_plans')
      .select('currency,monthly_price_minor,annual_price_minor')
      .eq('plan_code', plan)
      .eq('is_active', true)
      .single();
    if (planError || !planRow) redirect('/billing?error=price_unavailable');
    const amountMinor = Number(interval === 'annual' ? planRow.annual_price_minor : planRow.monthly_price_minor);
    const currency = String(planRow.currency ?? '').toUpperCase();
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || !/^[A-Z]{3}$/.test(currency)) {
      redirect('/billing?error=price_unavailable');
    }
    const provisioned = await createProviderRecurringPlan({
      admin,
      workspaceId: workspace.id,
      planCode: plan,
      interval: interval as 'monthly' | 'annual',
      provider,
      environment: environment as Environment,
      amountMinor,
      currency,
      secret
    });
    if (!('providerPlanId' in provisioned) || typeof provisioned.providerPlanId !== 'string') {
      redirect('/billing?error=' + ('error' in provisioned ? provisioned.error : 'plan_setup'));
    }
    recurringPlanId = provisioned.providerPlanId;
  }

  if (prepareEndedSubscription) {
    const { error: prepareError } = await supabase.rpc('prepare_commerce_subscription_for_new_checkout', {
      p_workspace_id: workspace.id
    });
    if (prepareError) redirect('/billing?error=subscription_status_unavailable');
  }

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

  if (recurringPlanId) {
    const { error: attachError } = await admin.rpc('attach_commerce_subscription_provider_plan_to_attempt', {
      p_payment_attempt_id: attemptId,
      p_provider_plan_id: recurringPlanId,
      p_billing_email: user.email.toLowerCase()
    });
    if (attachError) {
      await admin.rpc('fail_commerce_subscription_payment_initialization', {
        p_payment_attempt_id: attemptId,
        p_error_code: 'provider_contract_attach_failed'
      });
      redirect('/billing?error=subscription_setup');
    }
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
          ? {
              email: user.email,
              amount,
              currency,
              reference,
              callback_url: callback.toString(),
              ...(recurringPlanId ? { plan: recurringPlanId } : {}),
              metadata: { commerce_subscription_attempt_id: attemptId, workspace_id: workspace.id }
            }
          : {
              tx_ref: reference,
              amount: (amount / 100).toFixed(2),
              currency,
              redirect_url: callback.toString(),
              customer: { email: user.email },
              ...(recurringPlanId ? { payment_plan: Number(recurringPlanId) } : {}),
              meta: { commerce_subscription_attempt_id: attemptId, workspace_id: workspace.id }
            }),
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(15000)
      }
    );
    result = await response.json();
  } catch {
    // A timeout is ambiguous. Keep the pending attempt for signed-webhook and
    // provider-API reconciliation; never issue a second checkout reference.
    redirect('/billing?pending=1');
  }

  const envelope = isRecord(result) ? result : {};
  const payload = isRecord(envelope.data) ? envelope.data : {};
  const providerAccepted = response.ok && (provider === 'paystack' ? envelope.status === true : envelope.status === 'success');
  const returnedReference = provider === 'paystack' ? payload.reference : payload.tx_ref;
  const checkoutUrl = safeProviderCheckoutUrl(provider, provider === 'paystack' ? payload.authorization_url : payload.link);

  if (!providerAccepted) {
    try {
      await admin.rpc('fail_commerce_subscription_payment_initialization', {
        p_payment_attempt_id: attemptId,
        p_error_code: 'provider_initialization_rejected'
      });
    } catch {
      // The pending payment remains visible for review if the failure cannot be persisted.
    }
    redirect('/billing?error=provider_rejected');
  }
  if (returnedReference !== reference || !checkoutUrl) redirect('/billing?pending=1');
  redirect(checkoutUrl);
}

export async function cancelSubscriptionRenewalAction() {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!ownerOrAdmin(role)) redirect('/billing?error=permission');
  let contract: Record<string, unknown> | null;
  try {
    contract = await getProviderContractForAction(supabase, workspace.id);
  } catch {
    redirect('/billing?error=subscription_status_unavailable');
  }
  if (!contract || typeof contract.provider !== 'string'
    || typeof contract.provider_environment !== 'string'
    || typeof contract.provider_subscription_id !== 'string'
    || !contract.provider_subscription_id) {
    redirect('/billing?error=subscription_management_unavailable');
  }
  if (contract.provider_environment !== process.env.COMMERCE_PAYMENT_ENVIRONMENT) {
    redirect('/billing?error=provider_environment_mismatch');
  }
  const provider = contract.provider as Provider;
  const secret = getConfiguredPaymentProviderSecret(provider);
  if (!secret) redirect('/billing?error=provider_unconfigured');

  let cancellationConfirmed = false;
  try {
    if (provider === 'paystack') {
      const lookup = await fetch(`https://api.paystack.co/subscription/${encodeURIComponent(contract.provider_subscription_id)}`, {
        headers: { Authorization: 'Bearer ' + secret }, cache: 'no-store', redirect: 'error',
        signal: AbortSignal.timeout(12000)
      });
      const lookupResult: unknown = await lookup.json();
      const lookupData = isRecord(lookupResult) && isRecord(lookupResult.data) ? lookupResult.data : {};
      const emailToken = typeof lookupData.email_token === 'string' ? lookupData.email_token : '';
      if (!lookup.ok || !emailToken) throw new Error('Paystack subscription could not be verified for cancellation.');
      const disabled = await fetch('https://api.paystack.co/subscription/disable', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: contract.provider_subscription_id, token: emailToken }),
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000)
      });
      const disabledResult: unknown = await disabled.json();
      cancellationConfirmed = disabled.ok && isRecord(disabledResult) && disabledResult.status === true;
    } else {
      const subscriptionId = contract.provider_subscription_id;
      if (!/^\\d+$/.test(subscriptionId)) throw new Error('Invalid Flutterwave subscription identifier.');
      const disabled = await fetch(`https://api.flutterwave.com/v3/subscriptions/${subscriptionId}/cancel`, {
        method: 'PUT',
        headers: { Authorization: 'Bearer ' + secret }, cache: 'no-store', redirect: 'error',
        signal: AbortSignal.timeout(12000)
      });
      const disabledResult: unknown = await disabled.json();
      cancellationConfirmed = disabled.ok && isRecord(disabledResult) && disabledResult.status === 'success';
    }
  } catch {
    cancellationConfirmed = false;
  }
  if (!cancellationConfirmed) redirect('/billing?error=provider_cancellation_failed');

  const { error } = await supabase.rpc('cancel_commerce_subscription_renewal', { p_workspace_id: workspace.id });
  if (error) redirect('/billing?error=cancellation_sync');
  revalidatePath('/billing');
  revalidatePath('/dashboard');
  redirect('/billing?renewal_cancelled=1');
}

export async function manageSubscriptionPaymentMethodAction() {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!ownerOrAdmin(role)) redirect('/billing?error=permission');
  let contract: Record<string, unknown> | null;
  try {
    contract = await getProviderContractForAction(supabase, workspace.id);
  } catch {
    redirect('/billing?error=subscription_status_unavailable');
  }
  if (!contract || contract.provider !== 'paystack'
    || typeof contract.provider_subscription_id !== 'string' || !contract.provider_subscription_id
    || !['active','past_due'].includes(String(contract.status))) {
    redirect('/billing?error=payment_method_management_unavailable');
  }
  if (contract.provider_environment !== process.env.COMMERCE_PAYMENT_ENVIRONMENT) {
    redirect('/billing?error=provider_environment_mismatch');
  }
  const secret = getConfiguredPaymentProviderSecret('paystack');
  if (!secret) redirect('/billing?error=provider_unconfigured');

  let manageUrl: string | null = null;
  try {
    const response = await fetch(
      `https://api.paystack.co/subscription/${encodeURIComponent(contract.provider_subscription_id)}/manage/link`,
      { headers: { Authorization: 'Bearer ' + secret }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) }
    );
    const result: unknown = await response.json();
    const data = isRecord(result) && isRecord(result.data) ? result.data : {};
    const url = safeProviderCheckoutUrl('paystack', data.link);
    if (response.ok && isRecord(result) && result.status === true && url) manageUrl = url;
  } catch {
    manageUrl = null;
  }
  if (!manageUrl) redirect('/billing?error=payment_method_management_unavailable');
  redirect(manageUrl);
}

export async function reactivateSubscriptionRenewalAction() {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!ownerOrAdmin(role)) redirect('/billing?error=permission');

  let contract: Record<string, unknown> | null;
  try {
    contract = await getProviderContractForAction(supabase, workspace.id);
  } catch {
    redirect('/billing?error=subscription_status_unavailable');
  }
  if (!contract || typeof contract.provider !== 'string'
    || typeof contract.provider_environment !== 'string'
    || typeof contract.provider_subscription_id !== 'string'
    || !contract.provider_subscription_id
    || !['cancel_at_period_end', 'cancelled', 'past_due'].includes(String(contract.status))) {
    redirect('/billing?error=subscription_reactivation_unavailable');
  }
  if (contract.can_reactivate !== true) {
    redirect('/billing?error=subscription_reactivation_unavailable');
  }
  if (contract.provider_environment !== process.env.COMMERCE_PAYMENT_ENVIRONMENT) {
    redirect('/billing?error=provider_environment_mismatch');
  }

  const provider = contract.provider as Provider;
  if (contract.status === 'past_due' && provider !== 'paystack') {
    redirect('/billing?error=provider_retries_in_progress');
  }
  const secret = getConfiguredPaymentProviderSecret(provider);
  if (!secret) redirect('/billing?error=provider_unconfigured');
  let providerReactivated = false;
  let providerNextPaymentAt: string | null = null;

  try {
    if (provider === 'paystack') {
      const lookup = await fetch('https://api.paystack.co/subscription/' + encodeURIComponent(contract.provider_subscription_id), {
        headers: { Authorization: 'Bearer ' + secret },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(12000)
      });
      const lookupResult: unknown = await lookup.json();
      const lookupData = isRecord(lookupResult) && isRecord(lookupResult.data) ? lookupResult.data : {};
      const token = typeof lookupData.email_token === 'string' ? lookupData.email_token : '';
      if (lookup.ok && isRecord(lookupResult) && lookupResult.status === true && token) {
        const response = await fetch('https://api.paystack.co/subscription/enable', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: contract.provider_subscription_id, token }),
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(12000)
        });
        const result: unknown = await response.json();
        providerReactivated = response.ok && isRecord(result) && result.status === true;
        if (isRecord(result) && isRecord(result.data) && typeof result.data.next_payment_date === 'string') {
          providerNextPaymentAt = result.data.next_payment_date;
        }
      }
    } else {
      const response = await fetch(
        'https://api.flutterwave.com/v3/subscriptions/' + encodeURIComponent(contract.provider_subscription_id) + '/activate',
        {
          method: 'PUT',
          headers: { Authorization: 'Bearer ' + secret },
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(12000)
        }
      );
      const result: unknown = await response.json();
      providerReactivated = response.ok && isRecord(result) && result.status === 'success';
      if (isRecord(result) && isRecord(result.data) && typeof result.data.next_payment_date === 'string') {
        providerNextPaymentAt = result.data.next_payment_date;
      }
    }
  } catch {
    providerReactivated = false;
  }

  if (!providerReactivated) redirect('/billing?error=provider_reactivation_failed');
  const { error } = await supabase.rpc('reactivate_commerce_subscription_renewal', {
    p_workspace_id: workspace.id,
    p_next_payment_at: providerNextPaymentAt
  });
  if (error) redirect('/billing?error=reactivation_sync');
  revalidatePath('/billing');
  revalidatePath('/dashboard');
  redirect('/billing?renewal_reactivated=1');
}

export async function acknowledgeSubscriptionPaymentReturnAction(formData: FormData) {
  // A browser return is informational only. The payment worker and provider API
  // verification, not the redirect query string, determine the subscription state.
  const reference = value(formData, 'reference');
  if (!/^commerce_sub_[0-9a-f]{32}$/.test(reference)) redirect('/billing?error=invalid_return');
  redirect('/billing?pending=1');
}
