import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { canManageOrders } from '@/lib/merchant-permissions';

export const dynamic = 'force-dynamic';

type Shipment = {
  id: string;
  order_id: string;
  status: string;
  provider: string;
  courier_name: string;
  provider_shipment_id: string | null;
  tracking_reference: string | null;
  tracking_url: string | null;
  handoff_verified_at: string | null;
  provider_delivered_at: string | null;
  customer_fee_minor: number;
  provider_cost_minor: number;
  currency: string;
  booking_attempts: number;
  next_attempt_at: string | null;
  last_synced_at: string | null;
  last_error: string | null;
  created_at: string;
};
type Event = { shipment_id: string; normalized_status: string; message: string | null; location: string | null; happened_at: string | null; received_at: string };
type Order = { id: string; order_number: string; status: string; payment_status: string };

const STATUS_LABELS: Record<string, string> = {
  awaiting_payment: 'Awaiting payment',
  awaiting_supplier: 'Awaiting supplier',
  booking_pending: 'Booking queued',
  booking: 'Booking in progress',
  retry_scheduled: 'Retry scheduled',
  booked: 'Booked',
  picked_up: 'Picked up',
  in_transit: 'In transit',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  delivery_failed: 'Delivery failed',
  cancel_pending: 'Cancellation pending',
  cancelled: 'Cancelled',
  exception: 'Exception — verify with courier',
  failed: 'Booking failed — review required'
};

function statusClass(status: string) {
  if (status === 'delivered') return 'agent-status agent-status-approved';
  if (['failed','exception','delivery_failed'].includes(status)) return 'agent-status agent-status-rejected';
  if (['awaiting_payment','awaiting_supplier','booking_pending','booking','retry_scheduled'].includes(status)) return 'agent-status agent-status-pending';
  return 'agent-status';
}

export default async function ShippingPage() {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageOrders(role)) redirect('/dashboard');

  const { data, error } = await supabase.from('commerce_shipments')
    .select('id,order_id,status,provider,courier_name,provider_shipment_id,tracking_reference,tracking_url,handoff_verified_at,provider_delivered_at,customer_fee_minor,provider_cost_minor,currency,booking_attempts,next_attempt_at,last_synced_at,last_error,created_at')
    .eq('workspace_id', workspace.id)
    .order('created_at', { ascending: false })
    .limit(250);
  const shipments = (data ?? []) as Shipment[];
  const shipmentIds = shipments.map(shipment => shipment.id);
  const orderIds = [...new Set(shipments.map(shipment => shipment.order_id))];

  const [eventsResult, ordersResult] = await Promise.all([
    shipmentIds.length ? supabase.from('commerce_shipment_events')
      .select('shipment_id,normalized_status,message,location,happened_at,received_at')
      .eq('workspace_id', workspace.id)
      .in('shipment_id', shipmentIds)
      .order('happened_at', { ascending: false })
      .limit(2000) : { data: [], error: null },
    orderIds.length ? supabase.from('commerce_orders')
      .select('id,order_number,status,payment_status')
      .eq('workspace_id', workspace.id)
      .in('id', orderIds) : { data: [], error: null }
  ]);

  const orders = new Map(((ordersResult.data ?? []) as Order[]).map(order => [order.id, order]));
  const events = new Map<string, Event[]>();
  for (const event of (eventsResult.data ?? []) as Event[]) {
    const values = events.get(event.shipment_id) ?? [];
    if (values.length < 6) values.push(event);
    events.set(event.shipment_id, values);
  }

  const counts = {
    attention: shipments.filter(shipment => ['failed','exception','delivery_failed'].includes(shipment.status)).length,
    moving: shipments.filter(shipment => ['booked','picked_up','in_transit','out_for_delivery'].includes(shipment.status)).length,
    queued: shipments.filter(shipment => ['awaiting_supplier','booking_pending','booking','retry_scheduled'].includes(shipment.status)).length,
    delivered: shipments.filter(shipment => shipment.status === 'delivered').length
  };

  return (
    <>
      <div className="page-heading">
        <div><p className="eyebrow">FULFILMENT OPERATIONS</p><h1>Shipping & tracking</h1><p className="muted">Courier booking state, provider tracking and shipment event history for this workspace.</p></div>
        <Link href="/orders" className="secondary-button">View orders</Link>
      </div>
      {error || eventsResult.error || ordersResult.error ? <p className="notice-error">Some shipment data could not be loaded. Refresh or check the workspace database connection.</p> : null}
      <section className="metric-grid shipping-metrics">
        <article className="metric-card"><span>Need attention</span><strong>{counts.attention}</strong><small>Failed, exception or delivery failed</small></article>
        <article className="metric-card"><span>In transit</span><strong>{counts.moving}</strong><small>Booked, picked up or being delivered</small></article>
        <article className="metric-card"><span>Awaiting booking</span><strong>{counts.queued}</strong><small>Payment/supplier/worker queue</small></article>
        <article className="metric-card"><span>Delivered</span><strong>{counts.delivered}</strong><small>Provider-reported delivery</small></article>
      </section>
      <p className="shipping-safety-note"><strong>Ambiguous booking protection:</strong> A timeout or incomplete courier response is not automatically booked again. Check the Shipbubble merchant dashboard and reconcile the provider result before retrying an ambiguous booking. Tracking updates are provider-sourced and deduplicated.</p>
      {shipments.length ? <section className="shipping-list">
        {shipments.map(shipment => {
          const order = orders.get(shipment.order_id);
          const history = events.get(shipment.id) ?? [];
          return <article className="surface-card shipment-card" key={shipment.id}>
            <div className="shipment-card-heading">
              <div><p className="eyebrow">{shipment.provider.toUpperCase()} · {shipment.courier_name}</p><h2>{order?.order_number ?? 'Order unavailable'}</h2><small>Created {new Date(shipment.created_at).toLocaleString()} · {shipment.booking_attempts} booking attempts</small></div>
              <span className={statusClass(shipment.status)}>{STATUS_LABELS[shipment.status] ?? shipment.status}</span>
            </div>
            <div className="shipment-card-details">
              <div><span>Tracking reference</span><strong>{shipment.tracking_reference ?? (shipment.provider_shipment_id ? 'Provider ID ' + shipment.provider_shipment_id : 'Not assigned')}</strong></div>
              <div><span>Customer delivery fee</span><strong>{new Intl.NumberFormat('en-NG',{style:'currency',currency:shipment.currency}).format(shipment.customer_fee_minor / 100)}</strong></div>
              <div><span>Last tracking sync</span><strong>{shipment.last_synced_at ? new Date(shipment.last_synced_at).toLocaleString() : 'Not yet synced'}</strong></div>
              <div><span>Next booking retry</span><strong>{shipment.next_attempt_at ? new Date(shipment.next_attempt_at).toLocaleString() : 'Not scheduled'}</strong></div>
            </div>
            {shipment.tracking_url?.startsWith('https://') ? <a className="secondary-button shipment-track-link" href={shipment.tracking_url} target="_blank" rel="noopener noreferrer">Open courier tracking ↗</a> : null}
            {shipment.provider_delivered_at && !shipment.handoff_verified_at ? <p className="notice-info">Courier reported delivery; recipient SMS handoff verification is still required.</p> : null}
            {shipment.handoff_verified_at ? <p className="fine-print">Recipient handoff verified {new Date(shipment.handoff_verified_at).toLocaleString()}.</p> : null}
            {['failed','exception','delivery_failed'].includes(shipment.status) ? <p className="notice-error shipment-error-note">This shipment needs operator review. {shipment.last_error ? shipment.last_error.slice(0,180) : 'Check the provider dashboard and shipment event history before taking action.'}</p> : null}
            {history.length ? <details className="shipment-timeline"><summary>Tracking history ({history.length})</summary><ol>{history.map((event,index) => <li key={shipment.id + '-' + index}>
              <strong>{STATUS_LABELS[event.normalized_status] ?? event.normalized_status}</strong>
              {event.message ? <span>{event.message}</span> : null}
              {event.location ? <small>{event.location}</small> : null}
              <small>{event.happened_at ? new Date(event.happened_at).toLocaleString() : new Date(event.received_at).toLocaleString()}</small>
            </li>)}</ol></details> : <p className="fine-print">No courier tracking events have been recorded yet. A tracking timeline appears after booking and the first provider update.</p>}
          </article>;
        })}
      </section> : <section className="surface-card"><div className="empty-state"><strong>No shipments yet</strong><p>Shipments are created from validated checkout delivery quotes and booked only after payment verification.</p></div></section>}
      <p className="fine-print">This view does not display customer delivery addresses or contact details. Provider booking and tracking jobs require the protected Commerce worker, Shipbubble credentials and a healthy schedule.</p>
    </>
  );
}
