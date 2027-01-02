import { getMerchantContext } from '@/lib/merchant';
import {
  cancelSubscriptionRenewalAction,
  cancelSubscriptionTrialAction,
  manageSubscriptionPaymentMethodAction,
  reactivateSubscriptionRenewalAction,
  startSubscriptionCheckoutAction,
  startSubscriptionTrialAction
} from '@/app/actions/platform-billing';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
type Plan = {
  plan_code: string;
  display_name: string;
  currency: string;
  monthly_price_minor: number | null;
  annual_price_minor: number | null;
  trial_days: number;
  is_custom_priced: boolean;
};
type Subscription = {
  plan_code: string;
  status: string;
  billing_interval: string;
  current_period_end: string | null;
  trial_ends_at: string | null;
  grace_ends_at: string | null;
  cancel_at_period_end?: boolean;
};
type Invoice = {
  id: string;
  invoice_number: string;
  plan_code: string;
  total_minor: number;
  currency: string;
  status: string;
  period_start: string;
  period_end: string;
  issued_at: string;
};

function money(minor: number | null, currency: string) {
  if (minor === null) return 'Custom pricing';
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 2 }).format(minor / 100);
}

function messageForError(error: string | undefined) {
  const messages: Record<string,string> = {
    permission: 'Only workspace owners and admins can manage billing.',
    invalid: 'Choose a valid plan, billing interval and payment provider.',
    trial_used: 'A trial has already been used by this owner or workspace.',
    trial_cancel_failed: 'The active trial could not be cancelled. Refresh the subscription status and try again.',
    trial_failed: 'The trial could not be started. Check the existing subscription state.',
    payments_unavailable: 'Online billing remains disabled until the payment worker and payment environment are verified.',
    provider_unconfigured: 'The selected provider is not configured for this environment.',
    checkout_create: 'A subscription invoice or payment attempt could not be created.',
    provider_rejected: 'The payment provider rejected checkout initialization.',
    invalid_return: 'The billing return reference is invalid.',
    subscription_already_active: 'This workspace already has an active recurring subscription. Cancel it before starting another plan.',
    subscription_setup_pending: 'The subscription setup is still being reconciled. Do not start another checkout.',
    subscription_cancel_scheduled: 'Renewal has been cancelled at the provider. Your paid access remains until the current period ends.',
    provider_retries_in_progress: 'Flutterwave is still running its automatic failed-payment retry cycle. Commerce will not start a second charge while those retries are in progress.',
    subscription_recovery_unavailable: 'The provider subscription reference is not yet available. Billing recovery is paused until the signed lifecycle event is reconciled.',
    provider_change_requires_cancellation: 'You must cancel the existing provider subscription before changing providers.',
    payment_method_update_required: 'Update the saved Paystack payment method using the secure provider page, then re-enable the existing subscription. No new subscription checkout will be created.',
    plan_change_requires_cancellation: 'Changing plan or billing interval requires ending the current provider subscription first.',
    subscription_status_unavailable: 'The provider subscription status could not be verified. No new billing action was started.',
    provider_cancellation_failed: 'The payment provider did not confirm subscription cancellation.',
    cancellation_sync: 'The provider confirmed cancellation, but Commerce could not synchronize its billing state. Contact support before retrying.',
    provider_reactivation_failed: 'The payment provider did not confirm subscription reactivation.',
    reactivation_sync: 'The provider was reactivated, but Commerce could not synchronize the subscription state. Contact support before retrying.',
    subscription_reactivation_unavailable: 'This subscription cannot be reactivated. It may have expired or no longer have a provider mandate.',
    payment_method_management_unavailable: 'The provider could not create a secure payment-method update link.',
    renewal_cancelled: 'Recurring renewal has been cancelled. Access continues until the paid period ends.',
    renewal_reactivated: 'Recurring renewal has been reactivated by the payment provider.',
    pending: 'Payment is awaiting provider verification. Do not pay again while the same reference is pending.'
  };
  return error ? messages[error] ?? 'The billing operation could not be completed.' : '';
}

export default async function BillingPage({ searchParams }: { searchParams: SearchParams }) {
  const { supabase, workspace, role } = await getMerchantContext();
  const params = await searchParams;
  const [planResult, subscriptionResult, invoiceResult, providerContractResult] = await Promise.all([
    supabase.from('commerce_subscription_plans')
      .select('plan_code,display_name,currency,monthly_price_minor,annual_price_minor,trial_days,is_custom_priced')
      .eq('is_active', true).order('monthly_price_minor', { ascending: true, nullsFirst: false }),
    supabase.from('commerce_subscriptions')
      .select('plan_code,status,billing_interval,current_period_end,trial_ends_at,grace_ends_at')
      .eq('workspace_id', workspace.id).maybeSingle(),
    supabase.from('commerce_billing_invoices')
      .select('id,invoice_number,plan_code,total_minor,currency,status,period_start,period_end,issued_at')
      .eq('workspace_id', workspace.id).order('issued_at', { ascending: false }).limit(10),
    supabase.rpc('get_commerce_subscription_provider_contract', { p_workspace_id: workspace.id })
  ]);
  const plans = (planResult.data ?? []) as Plan[];
  const subscription = subscriptionResult.data as Subscription | null;
  const invoices = (invoiceResult.data ?? []) as Invoice[];
  const providerContract = providerContractResult.data && typeof providerContractResult.data === 'object'
    ? providerContractResult.data as {
        provider?: string;
        provider_environment?: string;
        provider_subscription_id?: string | null;
        status?: string;
        next_payment_at?: string | null;
        can_reactivate?: boolean;
        can_start_new_subscription?: boolean;
      }
    : null;
  const canManage = role === 'owner' || role === 'admin';
  const error = typeof params.error === 'string' ? params.error : undefined;
  const notice = messageForError(error);

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">BILLING &amp; PLAN</p>
          <h1>Subscription</h1>
          <p className="muted">Manage the Commerce plan for {workspace.name}. Your store and historical records remain yours.</p>
        </div>
      </div>
      {notice ? <p className="notice-error">{notice}</p> : null}
      {params.trial_started ? <p className="notice-success">Your 14-day trial has started. No payment will be taken when the trial ends.</p> : null}
      {params.pending ? <p className="notice-success">Your payment is awaiting provider verification. This page will not mark it paid from a browser redirect.</p> : null}
      {params.renewal_cancelled ? <p className="notice-success">Recurring renewal has been stopped by the provider. Your current paid access remains until the period ends.</p> : null}
      {params.renewal_reactivated ? <p className="notice-success">The provider confirmed recurring renewal is active again.</p> : null}
      {params.trial_cancelled ? <p className="notice-success">Your trial was cancelled. Your workspace is now on the Free plan.</p> : null}
      {params.trial_used ? <p className="notice-error">This account has already used its trial.</p> : null}
      <section className="surface-card">
        <div className="section-heading">
          <div><h2>Current subscription</h2><p className="muted">Billing status is updated only after a provider-verified payment event.</p></div>
        </div>
        <div className="metric-grid">
          <div><small>Plan</small><strong>{subscription?.plan_code ? subscription.plan_code.toUpperCase() : 'Not available'}</strong></div>
          <div><small>Status</small><strong>{(subscription?.status ?? 'Unknown').replaceAll('_',' ')}</strong></div>
          <div><small>Billing interval</small><strong>{subscription?.billing_interval ?? '—'}</strong></div>
          <div><small>Current period ends</small><strong>{subscription?.current_period_end ?? subscription?.trial_ends_at ?? '—'}</strong></div>
        </div>
        {subscription?.status === 'past_due' ? <p className="notice-error">The last renewal payment failed. Commerce has not extended the service period. {providerContract?.provider === 'paystack' ? 'Paystack does not automatically retry subscription charges. A verified recovery payment can restore the existing mandate.' : 'Flutterwave handles up to three automatic retries before cancelling its subscription. Wait for the provider retry cycle to finish before starting another plan.'} The seven-day grace policy remains unapproved.</p> : null}
        {providerContract ? <div className="subscription-provider-status">
          <p><strong>Recurring provider:</strong> {providerContract.provider} ({providerContract.provider_environment})</p>
          <p><strong>Provider status:</strong> {(providerContract.status ?? 'unknown').replaceAll('_',' ')}</p>
          {providerContract.next_payment_at ? <p><strong>Next provider charge:</strong> {providerContract.next_payment_at}</p> : null}
        </div> : null}
        {['active','past_due'].includes(providerContract?.status ?? '') && Boolean(providerContract?.provider_subscription_id) && canManage ? <form action={cancelSubscriptionRenewalAction} className="stack-form">
          <p className="fine-print">Cancel future renewals with the provider. Your paid access remains until the current service period ends.</p>
          <button className="secondary-button" type="submit">Cancel recurring renewal</button>
        </form> : null}
        {['cancel_at_period_end','cancelled'].includes(providerContract?.status ?? '') && Boolean(providerContract?.provider_subscription_id) && providerContract?.can_reactivate === true && canManage ? <form action={reactivateSubscriptionRenewalAction} className="stack-form">
          <p className="fine-print">The provider subscription is not renewing. Reactivation is available only while the current paid period is still active.</p>
          <button className="secondary-button" type="submit">Reactivate recurring renewal</button>
        </form> : null}
        {providerContract?.provider === 'paystack' && ['active','past_due'].includes(providerContract.status ?? '') && Boolean(providerContract.provider_subscription_id) && canManage ? <form action={manageSubscriptionPaymentMethodAction} className="stack-form">
          <p className="fine-print">Update the saved payment method on Paystack’s secure subscription page. Commerce never stores your card number.</p>
          <button className="secondary-button" type="submit">Manage payment method</button>
        </form> : null}
        {providerContract?.provider === 'paystack' && providerContract.status === 'past_due' && Boolean(providerContract.provider_subscription_id) && providerContract.can_reactivate === true && canManage ? <form action={reactivateSubscriptionRenewalAction} className="stack-form">
          <p className="fine-print">After updating the payment method, re-enable the existing Paystack subscription. The workspace remains past due until a new renewal charge is verified.</p>
          <button className="primary-button" type="submit">Re-enable existing recurring subscription</button>
        </form> : null}
        {subscription?.status === 'trialing' && canManage ? <form action={cancelSubscriptionTrialAction} className="stack-form"><p className="fine-print">You can cancel this trial at any time. Your workspace will move to the Free plan; no payment will be taken.</p><button className="secondary-button" type="submit">Cancel trial</button></form> : null}
      </section>

      <section className="surface-card">
        <div className="section-heading"><div><h2>Choose a plan</h2><p className="muted">Annual billing is priced at ten monthly payments—two months free. Starter, Growth and Pro include a 14-day trial.</p></div></div>
        <div className="content-columns billing-plan-grid">
          {plans.map((plan) => (
            <article className="surface-card" key={plan.plan_code}>
              <p className="eyebrow">{plan.plan_code.toUpperCase()}</p>
              <h3>{plan.display_name}</h3>
              <strong>{money(plan.monthly_price_minor,plan.currency)}<small> / month</small></strong>
              {plan.annual_price_minor !== null ? <p className="muted">{money(plan.annual_price_minor,plan.currency)} / year</p> : <p className="muted">Negotiated contract and service levels.</p>}
              {plan.trial_days === 14 ? <p className="fine-print">14-day trial. No automatic charge when the trial ends.</p> : null}
              {plan.plan_code === 'free' ? <p className="fine-print">Limited Free plan. No payment required.</p> : null}
              {plan.plan_code === 'enterprise' ? <p className="fine-print">Contact Commerce for a written quote.</p> : null}
              {canManage && ['starter','growth','pro'].includes(plan.plan_code) ? (
                <div className="stack-form">
                  {(!subscription || ['free','cancelled','suspended'].includes(subscription.status)) ? (
                    <form action={startSubscriptionTrialAction}>
                      <input type="hidden" name="plan_code" value={plan.plan_code} />
                      <button className="secondary-button" type="submit">Start 14-day trial</button>
                    </form>
                  ) : null}
                  {(!subscription || ['free','cancelled','suspended'].includes(subscription.status)
                    || providerContract?.can_start_new_subscription === true) ? (
                    <form action={startSubscriptionCheckoutAction} className="stack-form">
                      <input type="hidden" name="plan_code" value={plan.plan_code} />
                      <label>Billing interval
                        <select name="billing_interval" defaultValue="monthly">
                          <option value="monthly">Monthly</option>
                          <option value="annual">Annual · 2 months free</option>
                        </select>
                      </label>
                      <label>Payment provider
                        <select name="provider" defaultValue="paystack">
                          <option value="paystack">Paystack</option>
                          <option value="flutterwave">Flutterwave</option>
                        </select>
                      </label>
                      <button className="primary-button" type="submit">Start recurring subscription</button>
                    </form>
                  ) : null}

                  {subscription?.plan_code === plan.plan_code && ['active','cancel_at_period_end','past_due'].includes(subscription.status)
                    ? <p className="fine-print">Current subscription plan.</p> : null}
                </div>
              ) : null}
            </article>
          ))}
        </div>
        {!canManage ? <p className="fine-print">Ask your workspace owner or admin to change the subscription.</p> : null}
      </section>

      <section className="surface-card">
        <div className="section-heading"><div><h2>Invoices</h2><p className="muted">Subscription invoices and payment status for this workspace.</p></div></div>
        {invoices.length ? (
          <div className="table-wrap"><table><thead><tr><th>Invoice</th><th>Plan</th><th>Service period</th><th>Total</th><th>Status</th></tr></thead>
            <tbody>{invoices.map((invoice) => <tr key={invoice.id}>
              <td><strong>{invoice.invoice_number}</strong></td><td>{invoice.plan_code.toUpperCase()}</td>
              <td>{invoice.period_start} – {invoice.period_end}</td><td>{money(invoice.total_minor,invoice.currency)}</td>
              <td>{invoice.status.replaceAll('_',' ')}</td>
            </tr>)}</tbody>
          </table></div>
        ) : <div className="empty-state"><strong>No subscription invoices</strong><p>Your invoices appear here when you start a paid checkout.</p></div>}
      </section>
      <p className="fine-print">Paid plans use provider-managed recurring plans. Paystack or Flutterwave holds the payment authorization and performs scheduled debits; Commerce stores provider references, never card numbers. Only signed, provider-verified charges extend a subscription. A payment redirect alone is not proof of payment.</p>
    </>
  );
}
