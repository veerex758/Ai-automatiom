import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { canManagePayments } from '@/lib/merchant-permissions';
import { formatMinorAmount } from '@/lib/money';

export const dynamic = 'force-dynamic';

type Attempt = {
  id: string;
  order_id: string;
  provider: string;
  provider_reference: string | null;
  provider_environment: string | null;
  amount_minor: number;
  currency: string;
  status: string;
  reconciliation_status: string;
  reconciliation_attempts: number;
  next_reconciliation_at: string | null;
  last_reconciled_at: string | null;
  last_reconciliation_error: string | null;
  created_at: string;
};
type Order = { id: string; order_number: string; status: string; payment_status: string };

function maskReference(value: string | null) {
  if (!value) return 'Reference pending';
  if (value.length <= 6) return '••••';
  return '••••••' + value.slice(-4);
}

function stateCopy(attempt: Attempt) {
  if (attempt.reconciliation_status === 'manual_review') return 'Manual review required';
  if (attempt.reconciliation_status === 'resolved') return 'Reconciliation resolved';
  if (attempt.status === 'succeeded') return 'Payment verified';
  if (attempt.status === 'failed') return 'Provider reported failure';
  return 'Awaiting provider verification';
}

export default async function PaymentRecoveryPage() {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManagePayments(role)) redirect('/dashboard');

  const { data, error } = await supabase.from('commerce_payment_attempts')
    .select('id,order_id,provider,provider_reference,provider_environment,amount_minor,currency,status,reconciliation_status,reconciliation_attempts,next_reconciliation_at,last_reconciled_at,last_reconciliation_error,created_at')
    .eq('workspace_id', workspace.id)
    .in('provider', ['paystack', 'flutterwave'])
    .order('created_at', { ascending: false })
    .limit(250);

  const attempts = (data ?? []) as Attempt[];
  const orderIds = [...new Set(attempts.map(attempt => attempt.order_id))];
  const ordersResult = orderIds.length ? await supabase.from('commerce_orders')
    .select('id,order_number,status,payment_status')
    .eq('workspace_id', workspace.id)
    .in('id', orderIds) : { data: [], error: null };
  const orders = new Map(((ordersResult.data ?? []) as Order[]).map(order => [order.id, order]));

  const needsReview = attempts.filter(attempt => attempt.reconciliation_status === 'manual_review');
  const awaiting = attempts.filter(attempt => attempt.status === 'pending' && attempt.reconciliation_status === 'pending');
  const failed = attempts.filter(attempt => attempt.status === 'failed' || attempt.reconciliation_status === 'manual_review');
  const verified = attempts.filter(attempt => attempt.status === 'succeeded');
  const hasError = Boolean(error || ordersResult.error);

  return (
    <>
      <div className="page-heading">
        <div><p className="eyebrow">PAYMENT RELIABILITY</p><h1>Payment recovery</h1><p className="muted">Provider-verified payment attempts, webhook recovery and exceptions that need operator review.</p></div>
        <Link href="/orders" className="secondary-button">View orders</Link>
      </div>
      {hasError ? <p className="notice-error">Payment recovery data could not be loaded completely. Refresh or check the workspace database connection.</p> : null}
      <div className="metric-grid payment-recovery-metrics">
        <article className="metric-card"><span>Awaiting verification</span><strong>{awaiting.length}</strong><small>Provider status still non-terminal</small></article>
        <article className="metric-card"><span>Manual review</span><strong>{needsReview.length}</strong><small>Automatic reconciliation limit reached</small></article>
        <article className="metric-card"><span>Failed attempts</span><strong>{failed.length}</strong><small>Includes attempts needing manual review</small></article>
        <article className="metric-card"><span>Verified payments</span><strong>{verified.length}</strong><small>Provider-verified successes in this list</small></article>
      </div>
      <div className="payment-recovery-safety"><strong>Recovery is verification-first.</strong><span>Commerce checks the payment reference, amount, currency and provider transaction status before marking an order paid. This page does not create a second charge, force a payment status, or requeue an ambiguous provider transaction.</span></div>
      {attempts.length ? <section className="surface-card payment-recovery-list">
        <div className="section-heading"><div><h2>Recent provider attempts</h2><p className="muted">Latest 250 Paystack and Flutterwave attempts in this workspace.</p></div></div>
        <div className="table-wrap"><table>
          <thead><tr><th>Order</th><th>Provider</th><th>Amount</th><th>Payment</th><th>Reconciliation</th><th>Next check</th></tr></thead>
          <tbody>
            {attempts.map(attempt => {
              const order = orders.get(attempt.order_id);
              const isManual = attempt.reconciliation_status === 'manual_review';
              return <tr key={attempt.id}>
                <td><Link href="/orders" className="payment-order-link">{order?.order_number ?? 'Order unavailable'}</Link><small>{new Date(attempt.created_at).toLocaleString()}</small></td>
                <td><strong>{attempt.provider === 'paystack' ? 'Paystack' : 'Flutterwave'}</strong><small>{attempt.provider_environment ?? 'Environment not recorded'}</small><small>{maskReference(attempt.provider_reference)}</small></td>
                <td><strong>{formatMinorAmount(attempt.amount_minor, attempt.currency)}</strong></td>
                <td><span className={attempt.status === 'succeeded' ? 'agent-status agent-status-approved' : attempt.status === 'failed' ? 'agent-status agent-status-rejected' : 'agent-status agent-status-pending'}>{attempt.status}</span></td>
                <td><span className={isManual ? 'agent-status agent-status-rejected' : attempt.reconciliation_status === 'resolved' ? 'agent-status agent-status-approved' : 'agent-status agent-status-pending'}>{stateCopy(attempt)}</span><small>{attempt.reconciliation_attempts} verification attempts</small>{attempt.last_reconciliation_error ? <small className="payment-recovery-error" title={attempt.last_reconciliation_error}>{attempt.last_reconciliation_error.slice(0, 120)}</small> : null}</td>
                <td>{attempt.next_reconciliation_at ? new Date(attempt.next_reconciliation_at).toLocaleString() : attempt.last_reconciled_at ? 'Last checked ' + new Date(attempt.last_reconciled_at).toLocaleString() : 'Not scheduled'}</td>
              </tr>;
            })}
          </tbody>
        </table></div>
      </section> : <section className="surface-card"><div className="empty-state"><strong>No provider payment attempts yet</strong><p>Paystack and Flutterwave checkout attempts will appear here as merchants accept payments.</p></div></section>}
      <p className="fine-print">Provider references are masked. Cash and manually confirmed bank transfers are excluded from this provider reconciliation view. A manual-review payment must be checked against the provider dashboard and settlement evidence before any operator takes further action.</p>
    </>
  );
}
