import Link from 'next/link';
import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { formatMinorAmount } from '@/lib/money';
import GuestPaymentRetry from './guest-payment-retry';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

type Props = { params: Promise<{ publicToken: string }> };
type PublicOrderStatus = {
  shipment: {
    status: string;
    courier_name: string | null;
    tracking_reference: string | null;
    tracking_url: string | null;
  } | null;
  order_number: string;
  status: string;
  payment_status: string;
  subtotal_minor: number;
  delivery_fee_minor: number;
  total_minor: number;
  currency: string;
  created_at: string;
};

const statusCopy: Record<string, string> = {
  pending: 'Your order has been received and is waiting for confirmation.',
  confirmed: 'Your order has been confirmed.',
  processing: 'Your order is being prepared.',
  fulfilled: 'Your order has been fulfilled.',
  cancelled: 'This order has been cancelled.'
};

export default async function GuestOrderStatusPage({ params }: Props) {
  const { publicToken } = await params;

  if (!/^[0-9a-f]{32}$/.test(publicToken)
    || !process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_URL
    || !process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY) {
    notFound();
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('get_guest_commerce_order_status', {
    p_public_token: publicToken
  });

  if (error || !data) notFound();

  const order = data as PublicOrderStatus;

  return (
    <main className="auth-page">
      <section className="auth-card order-status-card">
        <Link className="auth-brand" href="/">Commerce<span>.</span></Link>
        <p className="eyebrow">ORDER STATUS</p>
        <h1>{order.order_number}</h1>
        <p className="muted">{statusCopy[order.status] ?? 'Your order status is being updated.'}</p>
        {order.delivery_fee_minor > 0 ? <div className="checkout-meta">
          <span>Delivery fee</span><strong>{formatMinorAmount(order.delivery_fee_minor, order.currency)}</strong>
        </div> : null}
        <div className="checkout-total">
          <span>Order total</span>
          <strong>{formatMinorAmount(order.total_minor, order.currency)}</strong>
        </div>
        <div className="checkout-meta">
          <span>Order status</span><strong>{order.status}</strong>
          <span>Payment status</span><strong>{order.payment_status}</strong>
          <span>Placed</span><strong>{new Date(order.created_at).toLocaleString()}</strong>
        </div>
        {order.shipment ? (
          <section className="surface-card">
            <p className="eyebrow">DELIVERY TRACKING</p>
            <h2>{order.shipment.courier_name ?? 'Your courier'}</h2>
            <div className="checkout-meta">
              <span>Shipment status</span><strong>{order.shipment.status.replace('_', ' ')}</strong>
              {order.shipment.tracking_reference ? <><span>Tracking reference</span><strong>{order.shipment.tracking_reference}</strong></> : null}
            </div>
            {order.shipment.tracking_url ? <a className="primary-button full-width" href={order.shipment.tracking_url} target="_blank" rel="noreferrer">Track your delivery</a> : <p className="muted">The courier has not supplied a tracking link yet.</p>}
          </section>
        ) : null}
        {order.payment_status === 'pending' ? (
          <p className="notice-info">Payment confirmation may take a moment. Refresh this page to check for an update. Do not pay again while this payment is pending.</p>
        ) : order.payment_status === 'paid' ? (
          <p className="form-success">Payment confirmed. Thank you for your order.</p>
        ) : order.payment_status === 'failed' ? (
          <>
            <p className="notice-error">The payment was not confirmed. Your stock hold is still associated with this order.</p>
            <GuestPaymentRetry publicToken={publicToken} />
          </>
        ) : null}
        <a className="secondary-button full-width" href={'/order-status/' + publicToken}>Refresh order status</a>
        <p className="fine-print">This private link shows order status only. It does not display your contact or payment details.</p>
      </section>
    </main>
  );
}
