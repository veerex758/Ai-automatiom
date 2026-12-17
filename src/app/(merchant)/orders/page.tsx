import Link from 'next/link';
import { updateOrderStatusAction } from '@/app/actions/merchant';
import { getMerchantContext } from '@/lib/merchant';
import { canManageOrders, canOperatePos } from '@/lib/merchant-permissions';
import { formatMinorAmount } from '@/lib/money';

type Props = { searchParams: Promise<{ error?: string; created?: string; updated?: string; query?: string; status?: string; payment?: string; page?: string }> };

type DeliveryAddressRow = {
  recipient_name: string;
  phone: string;
  address_line1: string;
  address_line2: string | null;
  city: string;
  region: string;
  postal_code: string | null;
  country_code: string;
};
type PaymentAttemptRow = { provider: string; status: string; provider_reference: string | null; created_at: string };
type OrderRow = {
  id: string;
  order_number: string;
  status: string;
  payment_status: string;
  currency: string;
  total_minor: number;
  delivery_fee_minor: number;
  created_at: string;
  commerce_sales_channels?: { display_name: string }[] | null;
  commerce_order_addresses?: DeliveryAddressRow[] | null;
  commerce_payment_attempts?: PaymentAttemptRow[] | null;
};
type ShipmentEventRow = {
  normalized_status: string;
  message: string | null;
  location: string | null;
  happened_at: string | null;
  received_at: string;
};
type ShipmentRow = {
  id: string;
  order_id: string;
  origin_workspace_id: string;
  status: string;
  courier_name: string;
  tracking_reference: string | null;
  tracking_url: string | null;
  customer_fee_minor: number;
  provider_cost_minor: number;
  currency: string;
  created_at: string;
  commerce_shipment_events?: ShipmentEventRow[] | null;
};

const shipmentStatusCopy: Record<string, string> = {
  awaiting_payment: 'Waiting for verified payment',
  awaiting_supplier: 'Waiting for supplier to pack',
  booking_pending: 'Courier booking queued',
  booking: 'Booking with courier',
  retry_scheduled: 'Courier booking retry scheduled',
  booked: 'Courier booked',
  picked_up: 'Parcel picked up',
  in_transit: 'In transit',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  delivery_failed: 'Delivery attempt failed',
  cancel_pending: 'Cancellation requested',
  cancelled: 'Shipment cancelled',
  exception: 'Courier exception',
  failed: 'Booking failed — operator review required'
};

export default async function OrdersPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  const canUpdateOrders = canManageOrders(role);
  const canCreatePosSale = canOperatePos(role);

  const searchTerm = typeof params.query === 'string' ? params.query.trim().slice(0, 80) : '';
  const requestedStatus = typeof params.status === 'string' ? params.status : 'all';
  const statusFilter = ['all', 'pending', 'confirmed', 'processing', 'fulfilled', 'cancelled'].includes(requestedStatus)
    ? requestedStatus
    : 'all';
  const requestedPayment = typeof params.payment === 'string' ? params.payment : 'all';
  const paymentFilter = ['all', 'pending', 'paid', 'failed', 'refunded'].includes(requestedPayment)
    ? requestedPayment
    : 'all';
  const parsedPage = Number.parseInt(params.page ?? '1', 10);
  const pageSize = 25;
  const requestedPage = Number.isSafeInteger(parsedPage) && parsedPage > 0 ? Math.min(parsedPage, 10000) : 1;
  const safeSearch = searchTerm.replace(/[\\\\%_]/g, (character) => '\\\\' + character);

  let orderQuery = supabase
    .from('commerce_orders')
    .select('id,order_number,status,payment_status,currency,total_minor,delivery_fee_minor,created_at,commerce_sales_channels(display_name),commerce_order_addresses(recipient_name,phone,address_line1,address_line2,city,region,postal_code,country_code),commerce_payment_attempts(provider,status,provider_reference,created_at)', { count: 'exact' })
    .eq('workspace_id', workspace.id)
    .order('created_at', { ascending: false });

  if (searchTerm) orderQuery = orderQuery.ilike('order_number', '%' + safeSearch + '%');
  if (statusFilter !== 'all') orderQuery = orderQuery.eq('status', statusFilter);
  if (paymentFilter !== 'all') orderQuery = orderQuery.eq('payment_status', paymentFilter);

  const ordersResult = await orderQuery.range((requestedPage - 1) * pageSize, requestedPage * pageSize - 1);
  const totalCount = ordersResult.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const currentPage = Math.min(requestedPage, totalPages);
  const pageParams = new URLSearchParams();
  if (searchTerm) pageParams.set('query', searchTerm);
  if (statusFilter !== 'all') pageParams.set('status', statusFilter);
  if (paymentFilter !== 'all') pageParams.set('payment', paymentFilter);
  const pageHref = (page: number) => {
    const next = new URLSearchParams(pageParams);
    next.set('page', String(page));
    return '/orders?' + next.toString();
  };

  const orderIds = (ordersResult.data ?? []).map((order) => order.id);
  const shipmentResult = canUpdateOrders && orderIds.length
    ? await supabase
        .from('commerce_shipments')
        .select('id,order_id,origin_workspace_id,status,courier_name,tracking_reference,tracking_url,customer_fee_minor,provider_cost_minor,currency,created_at,commerce_shipment_events(normalized_status,message,location,happened_at,received_at)')
        .eq('workspace_id', workspace.id)
        .in('order_id', orderIds)
        .order('created_at', { ascending: false })
    : { data: [], error: null };
  const shipments = (shipmentResult.data ?? []) as unknown as ShipmentRow[];
  const shipmentByOrder = new Map(shipments.map((shipment) => [shipment.order_id, shipment]));

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">SALES OPERATIONS</p>
          <h1>Orders</h1>
          <p className="muted">Track customer orders, payment confirmation and courier delivery.</p>
        </div>
        {canCreatePosSale ? <Link className="primary-button link-button" href="/pos">＋ New order</Link> : null}
      </div>

      {params.error ? <p className="notice-error">That order action could not be completed. Check the order state and try again.</p> : null}
      {params.created ? <p className="notice-success">Order created successfully.</p> : null}
      {params.updated ? <p className="notice-success">Order status updated.</p> : null}
      {shipmentResult.error ? <p className="notice-error">Courier delivery details are temporarily unavailable. Order records remain accessible.</p> : null}

      <section className="surface-card">
        <div className="section-heading">
          <div>
            <h2>All orders</h2>
            <p className="muted">{totalCount} orders · Page {currentPage} of {totalPages}</p>
          </div>
        </div>

        <form method="get" action="/orders" className="catalogue-filter-form">
          <label>Find an order<input type="search" name="query" defaultValue={searchTerm} maxLength={80} placeholder="Order number" /></label>
          <label>Order status<select name="status" defaultValue={statusFilter}>
            <option value="all">All statuses</option><option value="pending">Pending</option><option value="confirmed">Confirmed</option><option value="processing">Processing</option><option value="fulfilled">Fulfilled</option><option value="cancelled">Cancelled</option>
          </select></label>
          <label>Payment<select name="payment" defaultValue={paymentFilter}>
            <option value="all">All payments</option><option value="pending">Pending</option><option value="paid">Paid</option><option value="failed">Failed</option><option value="refunded">Refunded</option>
          </select></label>
          <button className="secondary-button" type="submit">Apply filters</button>
          {searchTerm || statusFilter !== 'all' || paymentFilter !== 'all' ? <Link className="table-action" href="/orders">Clear</Link> : null}
        </form>

        {ordersResult.data?.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Channel</th>
                  <th>Order status</th>
                  <th>Payment</th>
                  <th>Total</th>
                  <th>Next action</th>
                  <th>Courier / tracking</th>
                </tr>
              </thead>
              <tbody>
                {ordersResult.data.map((rawOrder) => {
                  const order = rawOrder as unknown as OrderRow;
                  const next = order.status === 'pending'
                    ? 'confirmed'
                    : order.status === 'confirmed'
                      ? 'processing'
                      : order.status === 'processing'
                        ? 'fulfilled'
                        : null;
                  const delivery = canUpdateOrders ? order.commerce_order_addresses?.[0] : undefined;
                  const shipment = shipmentByOrder.get(order.id);
                  const pendingAttempt = [...(order.commerce_payment_attempts ?? [])]
                    .filter((attempt) => attempt.status === 'pending')
                    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
                  const pendingGateway = pendingAttempt?.provider === 'paystack' || pendingAttempt?.provider === 'flutterwave'
                    ? pendingAttempt.provider
                    : null;

                  return (
                    <tr key={order.id}>
                      <td>
                        <strong>{order.order_number}</strong>
                        <small>{new Date(order.created_at).toLocaleString()}</small>
                        {delivery ? <small>Ship to: {delivery.recipient_name}, {delivery.address_line1}, {delivery.city}, {delivery.region}</small> : null}
                      </td>
                      <td>{order.commerce_sales_channels?.[0]?.display_name ?? 'Sales channel'}</td>
                      <td><span className={'status-pill status-' + order.status}>{order.status}</span></td>
                      <td>{order.payment_status}</td>
                      <td>
                        {formatMinorAmount(order.total_minor, order.currency)}
                        {order.delivery_fee_minor > 0 ? <small>Includes {formatMinorAmount(order.delivery_fee_minor, order.currency)} delivery</small> : null}
                      </td>
                      <td>
                        {canUpdateOrders && next && order.payment_status === 'paid'
                          ? <form action={updateOrderStatusAction} className="inline-action">
                              <input type="hidden" name="order_id" value={order.id} />
                              <input type="hidden" name="status" value={next} />
                              <button className="table-action" type="submit">Mark {next}</button>
                            </form>
                          : canUpdateOrders && order.payment_status !== 'paid' && pendingGateway
                            ? <Link href={`/orders/${order.id}/checkout?provider=${pendingGateway}`}>Continue {pendingGateway}</Link>
                            : canUpdateOrders && order.payment_status !== 'paid' && !pendingAttempt
                              ? <Link href={`/orders/${order.id}/checkout?provider=paystack`}>Payment options</Link>
                              : canUpdateOrders && order.payment_status !== 'paid'
                                ? <span>Awaiting payment confirmation</span>
                                : 'Manager action required'}
                      </td>
                      <td>
                        {shipment ? (
                          <div className="stack-form">
                            <strong>{shipment.courier_name || 'Courier shipment'}</strong>
                            <span className={'status-pill status-' + shipment.status}>{shipmentStatusCopy[shipment.status] ?? shipment.status.replaceAll('_', ' ')}</span>
                            <small>{shipment.origin_workspace_id === workspace.id ? 'Merchant pickup' : 'Supplier-origin dropshipping'}</small>
                            <small>Customer delivery fee: {formatMinorAmount(shipment.customer_fee_minor, shipment.currency)}</small>
                            {shipment.provider_cost_minor !== shipment.customer_fee_minor
                              ? <small>Carrier wallet cost: {formatMinorAmount(shipment.provider_cost_minor, shipment.currency)}</small>
                              : null}
                            {shipment.tracking_reference ? <small>Tracking: {shipment.tracking_reference}</small> : null}
                            {shipment.tracking_url
                              ? <a className="table-action" href={shipment.tracking_url} target="_blank" rel="noreferrer">Track shipment</a>
                              : shipment.status === 'booking_pending' || shipment.status === 'booking' || shipment.status === 'retry_scheduled'
                                ? <small>Courier booking is being processed.</small>
                                : <small>Tracking link will appear after courier confirmation.</small>}
                            {shipment.commerce_shipment_events?.length ? (
                              <details>
                                <summary>Delivery history ({shipment.commerce_shipment_events.length})</summary>
                                <ol className="shipment-timeline">
                                  {[...shipment.commerce_shipment_events]
                                    .sort((a, b) => (a.happened_at ?? a.received_at).localeCompare(b.happened_at ?? b.received_at))
                                    .map((event, index) => (
                                      <li key={shipment.id + ':' + index}>
                                        <strong>{event.normalized_status.replaceAll('_', ' ')}</strong>
                                        {event.message ? <small>{event.message}</small> : null}
                                        {event.location ? <small>{event.location}</small> : null}
                                        <small>{new Date(event.happened_at ?? event.received_at).toLocaleString()}</small>
                                      </li>
                                    ))}
                                </ol>
                              </details>
                            ) : null}
                          </div>
                        ) : order.payment_status === 'paid' && order.currency === 'NGN'
                          ? <small>Live courier options are selected by the customer during storefront checkout. POS and legacy orders need a delivery quote workflow before courier booking.</small>
                          : <small>Courier booking becomes available after a verified NGN checkout with a delivery address.</small>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">
            <span className="empty-icon">↗</span>
            <strong>{searchTerm || statusFilter !== 'all' || paymentFilter !== 'all' ? 'No matching orders' : 'No orders yet'}</strong>
            <p>{searchTerm || statusFilter !== 'all' || paymentFilter !== 'all' ? 'Change the search or filters and try again.' : 'Start an order from POS or capture one from WhatsApp/social.'}</p>
            {canCreatePosSale ? <Link href="/pos">Create an order</Link> : <span>Contact a workspace manager to record a sale.</span>}
          </div>
        )}
        {totalPages > 1 ? <nav className="catalogue-pagination" aria-label="Order pages">
          {currentPage > 1 ? <Link className="secondary-button" href={pageHref(currentPage - 1)}>Previous</Link> : <span />}
          <span>Page {currentPage} of {totalPages}</span>
          {currentPage < totalPages ? <Link className="secondary-button" href={pageHref(currentPage + 1)}>Next</Link> : <span />}
        </nav> : null}
      </section>
    </>
  );
}
