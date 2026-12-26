import Link from 'next/link';
import { redirect } from 'next/navigation';
import { initializePaymentAction } from '@/app/actions/merchant';
import { getMerchantContext } from '@/lib/merchant';
import { formatMinorAmount } from '@/lib/money';

type PaymentAttempt = { id: string; provider: string; status: string; provider_reference: string | null; amount_minor: number; currency: string; created_at: string };


type Props = {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ provider?: string; error?: string }>;
};

const errorMessages: Record<string, string> = {
  not_configured: 'This payment provider is not configured yet. Add the server credentials before accepting online payments.',
  customer_email: 'Add a valid email to this order’s customer profile before starting online checkout.',
  provider: 'The provider could not start checkout. No payment has been marked as paid.',
  reference: 'Checkout started but its reference could not be saved. Contact support before retrying.',
  pending: 'Another payment attempt is still pending. Do not switch providers or start a second charge until the first outcome is resolved.',
  retry: 'A new payment attempt could not be created.',
  currency: 'Online checkout currently supports NGN orders only.',
  closed: 'This order is already paid or is no longer eligible for payment.'
};

export default async function CheckoutPage({ params, searchParams }: Props) {
  const { orderId } = await params;
  const query = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (role === 'cashier') redirect('/pos');
  const [orderResult, attemptsResult] = await Promise.all([
    supabase.from('commerce_orders').select('id,order_number,status,payment_status,total_minor,currency,created_at').eq('id', orderId).eq('workspace_id', workspace.id).single(),
    supabase.from('commerce_payment_attempts').select('id,provider,status,provider_reference,amount_minor,currency,created_at').eq('order_id', orderId).eq('workspace_id', workspace.id).order('created_at', { ascending: false })
  ]);
  const order = orderResult.data;

  if (!order) {
    return <section className="surface-card"><h1>Order not found</h1><p className="muted">This order does not belong to the current workspace.</p><Link href="/orders">Return to orders</Link></section>;
  }

  const pendingAttempt = attemptsResult.data?.find((attempt: PaymentAttempt) => attempt.status === 'pending') ?? null;
  const pendingGatewayProvider = pendingAttempt?.provider === 'paystack' || pendingAttempt?.provider === 'flutterwave'
    ? pendingAttempt.provider
    : null;
  const provider = pendingGatewayProvider ?? (query.provider === 'flutterwave' ? 'flutterwave' : 'paystack');
  const hasManualPendingAttempt = Boolean(pendingAttempt && !pendingGatewayProvider);
  const hasInitializedGatewayAttempt = Boolean(pendingGatewayProvider && pendingAttempt?.provider_reference);

  return (
    <section className="checkout-wrap">
      <Link className="back-link" href="/orders">← Back to orders</Link>
      <article className="surface-card checkout-card">
        <p className="eyebrow">SECURE PAYMENT</p>
        <h1>Complete order {order.order_number}</h1>
        <p className="muted">Payment confirmations are checked server-to-server. Returning from a gateway does not mark an order paid.</p>
        <div className="checkout-total"><span>Order total</span><strong>{formatMinorAmount(order.total_minor, order.currency)}</strong></div>
        <div className="checkout-meta"><span>Order status</span><strong>{order.status}</strong><span>Payment status</span><strong>{order.payment_status}</strong></div>
        {query.error && errorMessages[query.error] ? <p className="notice-error">{errorMessages[query.error]}</p> : null}
        {order.payment_status === 'paid' ? <p className="notice-success">This order has a verified payment confirmation.</p> : hasManualPendingAttempt ? <p className="notice-info">A {pendingAttempt?.provider.replace('_', ' ')} payment is still pending. Resolve or reconcile that payment before starting an online charge.</p> : hasInitializedGatewayAttempt ? <p className="notice-info">A {pendingGatewayProvider} payment has already been initialized. Wait for verified provider confirmation or reconcile its status before attempting another charge.</p> : <form action={initializePaymentAction} className="stack-form">
            <input type="hidden" name="order_id" value={order.id} />
            {pendingAttempt ? <><input type="hidden" name="provider" value={provider} /><p className="form-hint">Continuing the existing {provider} attempt. The payment provider will not be switched.</p></> : <label>Payment provider<select name="provider" defaultValue={provider}><option value="paystack">Paystack</option><option value="flutterwave">Flutterwave</option></select></label>}
            <button className="primary-button" type="submit" disabled={order.status === 'cancelled' || order.status === 'fulfilled'}>Continue to secure checkout</button>
          </form>}
        <div className="payment-history"><h2>Payment attempts</h2>{attemptsResult.data?.length ? attemptsResult.data.map((attempt: PaymentAttempt) => <div className="payment-history-row" key={attempt.id}><span>{attempt.provider}</span><span>{attempt.status}</span><span>{formatMinorAmount(attempt.amount_minor, attempt.currency)}</span></div>) : <p className="muted">No payment attempts yet.</p>}</div>
      </article>
    </section>
  );
}
