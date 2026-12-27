import Link from 'next/link';
import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createCommercePaymentService } from '@/lib/payments/service';
import { formatMinorAmount } from '@/lib/money';
import GuestPaymentRetry from './guest-payment-retry';
import DeliveryHandoffCode from './delivery-handoff-code';
import ReviewSubmission from '@/components/marketing/review-submission';
import CustomerReferralCode from '@/components/marketing/customer-referral-code';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

type Props = { params: Promise<{ publicToken: string }> };
type PublicShipmentEvent = {
  status: string;
  message: string | null;
  location: string | null;
  happened_at: string | null;
};
type PublicShipment = {
  id: string;
  status: string;
  provider_delivered_at?: string | null;
  courier_name: string | null;
  tracking_reference: string | null;
  tracking_url: string | null;
  created_at: string;
  events: PublicShipmentEvent[];
};
type PublicOrderStatus = {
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
  const shipmentService = createCommercePaymentService();
  const trackingResult = order.payment_status === 'paid'
    ? await shipmentService.rpc('get_guest_commerce_shipment_tracking', { p_public_token: publicToken })
    : { data: null, error: null };
  const shipments = Array.isArray(trackingResult.data)
    ? trackingResult.data as PublicShipment[]
    : [];
  const reviewCandidatesResult = order.payment_status === 'paid' && shipments.some((shipment) => shipment.status === 'delivered')
    ? await shipmentService.rpc('get_guest_commerce_review_candidates', { p_public_token: publicToken })
    : { data: null, error: null };
  const reviewCandidates = Array.isArray(reviewCandidatesResult.data)
    ? reviewCandidatesResult.data as Array<{ order_item_id: string; product_title: string; review_submitted: boolean }>
    : [];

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
        {shipments.length ? (
          <section className="surface-card">
            <p className="eyebrow">DELIVERY TRACKING</p>
            <h2>Your shipment{shipments.length > 1 ? 's' : ''}</h2>
            {shipments.map((shipment, shipmentIndex) => (
              <article className="shipment-tracking-card" key={shipmentIndex}>
                <div className="checkout-meta">
                  <span>Courier</span><strong>{shipment.courier_name ?? 'Courier service'}</strong>
                  <span>Shipment status</span><strong>{shipment.status.replaceAll('_', ' ')}</strong>
                  {shipment.tracking_reference ? <><span>Tracking reference</span><strong>{shipment.tracking_reference}</strong></> : null}
                </div>
                {shipment.status === 'out_for_delivery' ? (
                  <DeliveryHandoffCode publicToken={publicToken} shipmentId={shipment.id} />
                ) : null}
                {shipment.provider_delivered_at && shipment.status !== 'delivered' ? (
                  <p className="notice-info">The courier has reported delivery. Your seller is waiting for the SMS handoff code to confirm you received the parcel.</p>
                ) : null}
                {shipment.tracking_url
                  ? <a className="primary-button full-width" href={shipment.tracking_url} target="_blank" rel="noreferrer">Track your delivery</a>
                  : <p className="muted">The courier has not supplied a public tracking link yet.</p>}
                {shipment.events?.length ? (
                  <ol className="shipment-timeline">
                    {shipment.events.map((event, eventIndex) => (
                      <li key={shipmentIndex + ':' + eventIndex}>
                        <strong>{event.status.replaceAll('_', ' ')}</strong>
                        {event.message ? <small>{event.message}</small> : null}
                        {event.location ? <small>{event.location}</small> : null}
                        {event.happened_at ? <small>{new Date(event.happened_at).toLocaleString()}</small> : null}
                      </li>
                    ))}
                  </ol>
                ) : <p className="fine-print">Courier updates will appear here as the parcel moves.</p>}
              </article>
            ))}
          </section>
        ) : order.payment_status === 'paid' ? (
          <p className="notice-info">Payment is confirmed. Shipment details will appear when your seller or supplier dispatches the parcel.</p>
        ) : null}
        {reviewCandidates.length ? <ReviewSubmission publicToken={publicToken} candidates={reviewCandidates} /> : null}
        {order.payment_status==='paid'&&shipments.some((shipment)=>shipment.status==='delivered')
          ? <CustomerReferralCode publicToken={publicToken} storeName="this store" /> : null}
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
        <p className="fine-print">This private link shows order status only. It does not display your contact or payment details. The handoff code is sent to the saved delivery phone, not shown on this page.</p>
      </section>
    </main>
  );
}
