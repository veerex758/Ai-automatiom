import Link from 'next/link';
import { redirect } from 'next/navigation';
import { confirmCommerceBankTransferAction, reconcileCommerceRefundAction, requestCommerceRefundAction, requestCommerceReturnAction, transitionCommerceReturnAction, updateOrderStatusAction, verifyShipmentHandoffOtpAction } from '@/app/actions/merchant';
import { getMerchantContext } from '@/lib/merchant';
import { canManageOrders, canOperatePos } from '@/lib/merchant-permissions';
import { formatMinorAmount } from '@/lib/money';
import { randomUUID } from 'node:crypto';

type Props = { searchParams: Promise<{ error?: string; created?: string; updated?: string; refund?: string; return?: string; bank_transfer?: string; handoff?: string; query?: string; status?: string; payment?: string; page?: string }> };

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
type PaymentAttemptRow = { id: string; provider: string; status: string; provider_reference: string | null; amount_minor: number; currency: string; created_at: string };
type OrderItemRow = { id: string; title_snapshot: string; sku_snapshot: string | null; quantity: number; unit_price_minor: number };
type RefundRow = { id: string; payment_attempt_id: string; provider: string; provider_refund_id: string | null; provider_refund_reference: string | null; amount_minor: number; currency: string; status: string; reason: string; created_at: string };
type ReturnRow = { id: string; order_item_id: string; quantity: number; reason: string; status: string; restock_requested: boolean; created_at: string };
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
  commerce_order_items?: OrderItemRow[] | null;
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
  handoff_verified_at: string | null;
  provider_delivered_at: string | null;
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
  if (role === 'cashier') redirect('/pos');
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
  const buildOrderQuery = () => {
    let query = supabase
      .from('commerce_orders')
      .select('id,order_number,status,payment_status,currency,total_minor,delivery_fee_minor,created_at,commerce_sales_channels(display_name),commerce_order_addresses(recipient_name,phone,address_line1,address_line2,city,region,postal_code,country_code),commerce_payment_attempts(id,provider,status,provider_reference,amount_minor,currency,created_at),commerce_order_items(id,title_snapshot,sku_snapshot,quantity,unit_price_minor)', { count: 'exact' })
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false });
    if (searchTerm) query = query.ilike('order_number', '%' + safeSearch + '%');
    if (statusFilter !== 'all') query = query.eq('status', statusFilter);
    if (paymentFilter !== 'all') query = query.eq('payment_status', paymentFilter);
    return query;
  };
  let ordersResult = await buildOrderQuery().range((requestedPage - 1) * pageSize, requestedPage * pageSize - 1);
  const totalCount = ordersResult.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const currentPage = Math.min(requestedPage, totalPages);
  if (currentPage !== requestedPage) {
    ordersResult = await buildOrderQuery().range((currentPage - 1) * pageSize, currentPage * pageSize - 1);
  }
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
        .select('id,order_id,origin_workspace_id,status,courier_name,tracking_reference,tracking_url,handoff_verified_at,provider_delivered_at,customer_fee_minor,provider_cost_minor,currency,created_at,commerce_shipment_events(normalized_status,message,location,happened_at,received_at)')
        .eq('workspace_id', workspace.id)
        .in('order_id', orderIds)
        .order('created_at', { ascending: false })
    : { data: [], error: null };
  const shipments = (shipmentResult.data ?? []) as unknown as ShipmentRow[];
  const shipmentByOrder = new Map(shipments.map((shipment) => [shipment.order_id, shipment]));
  const [refundsResult, returnsResult] = orderIds.length ? await Promise.all([
    supabase.from('commerce_refund_requests')
      .select('id,order_id,payment_attempt_id,provider,provider_refund_id,provider_refund_reference,amount_minor,currency,status,reason,created_at')
      .eq('workspace_id', workspace.id).in('order_id', orderIds).order('created_at', { ascending: false }),
    supabase.from('commerce_return_requests')
      .select('id,order_id,order_item_id,quantity,reason,status,restock_requested,created_at')
      .eq('workspace_id', workspace.id).in('order_id', orderIds).order('created_at', { ascending: false })
  ]) : [{ data: [], error: null }, { data: [], error: null }];
  const refundsByOrder = new Map<string, RefundRow[]>();
  for (const item of (refundsResult.data ?? []) as Array<RefundRow & { order_id: string }>) {
    const current = refundsByOrder.get(item.order_id) ?? [];
    current.push(item);
    refundsByOrder.set(item.order_id, current);
  }
  const returnsByOrder = new Map<string, ReturnRow[]>();
  for (const item of (returnsResult.data ?? []) as Array<ReturnRow & { order_id: string }>) {
    const current = returnsByOrder.get(item.order_id) ?? [];
    current.push(item);
    returnsByOrder.set(item.order_id, current);
  }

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
      {params.handoff === 'verified' ? <p className="notice-success">Recipient handoff verified. The shipment is now marked delivered.</p> : null}
      {params.error?.startsWith('handoff') ? <p className="notice-error">The handoff code could not be verified. Check that it is current and correct; expired codes and codes with five failed attempts cannot be reused.</p> : null}
      {params.bank_transfer === 'confirmed' ? <p className="notice-success">Bank transfer recorded as received. The order is now marked paid.</p> : null}
      {params.error?.startsWith('bank_transfer') ? <p className="notice-error">The bank transfer could not be confirmed. Check the order, payment attempt and statement reference; do not mark a transfer paid based only on a customer screenshot or SMS.</p> : null}
      {params.refund === 'completed' ? <p className="notice-success">The payment provider confirmed the refund.</p> : null}
      {params.refund === 'processing' ? <p className="notice-success">Refund submitted. It remains pending until the provider confirms the final outcome.</p> : null}
      {params.refund === 'reconcile' ? <p className="notice-error">The refund outcome is uncertain. Commerce has reserved the amount and requires reconciliation before another request.</p> : null}
      {params.refund === 'existing' ? <p className="notice-success">This refund request was already submitted; no duplicate provider request was sent.</p> : null}
      {params.refund === 'failed' ? <p className="notice-error">The provider confirmed that this refund failed. The reserved balance has been released.</p> : null}
      {params.return === 'requested' || params.return === 'updated' ? <p className="notice-success">Return record updated.</p> : null}
      {params.error?.startsWith('refund') ? <p className="notice-error">The refund could not be completed: {params.error.replaceAll('_',' ')}. Check the refund record before retrying.</p> : null}
      {params.error?.startsWith('return') ? <p className="notice-error">The return could not be completed: {params.error.replaceAll('_',' ')}.</p> : null}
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
          <div className="table-wrap orders-table-wrap">
            <table className="orders-table">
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
                  const pendingBankTransfer = pendingAttempt?.provider === 'bank_transfer' ? pendingAttempt : null;
                  const nextActionLabel = canUpdateOrders && next && order.payment_status === 'paid'
                    ? `Mark ${next}`
                    : canUpdateOrders && order.payment_status !== 'paid' && pendingGateway
                      ? `Continue ${pendingGateway}`
                      : canUpdateOrders && pendingBankTransfer
                        ? 'Confirm bank transfer'
                        : canUpdateOrders && order.payment_status !== 'paid' && !pendingAttempt
                          ? 'Payment options'
                          : canUpdateOrders && order.payment_status !== 'paid'
                            ? 'Awaiting payment'
                            : 'Manager action required';
                  const paidAttempt = [...(order.commerce_payment_attempts ?? [])]
                    .filter((attempt) => attempt.status === 'succeeded' && (attempt.provider === 'paystack' || attempt.provider === 'flutterwave'))
                    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
                  const orderRefunds = refundsByOrder.get(order.id) ?? [];
                  const reservedRefundMinor = orderRefunds
                    .filter((refund) => refund.payment_attempt_id === paidAttempt?.id && refund.status !== 'failed')
                    .reduce((sum, refund) => sum + refund.amount_minor, 0);
                  const refundableMinor = paidAttempt ? Math.max(0, paidAttempt.amount_minor - reservedRefundMinor) : 0;
                  const orderReturns = returnsByOrder.get(order.id) ?? [];

                  return (
                    <tr key={order.id} className="order-table-row">
                      <td data-label="Order">
                        <strong>{order.order_number}</strong>
                        <small>{new Date(order.created_at).toLocaleString()}</small>
                        {delivery ? <small>Ship to: {delivery.recipient_name}, {delivery.address_line1}, {delivery.city}, {delivery.region}</small> : null}
                      </td>
                      <td data-label="Channel">{order.commerce_sales_channels?.[0]?.display_name ?? 'Sales channel'}</td>
                      <td data-label="Order status"><span className={'status-pill status-' + order.status}>{order.status}</span></td>
                      <td data-label="Payment"><span className={'status-pill status-' + order.payment_status}>{order.payment_status}</span></td>
                      <td data-label="Total">
                        {formatMinorAmount(order.total_minor, order.currency)}
                        {order.delivery_fee_minor > 0 ? <small>Includes {formatMinorAmount(order.delivery_fee_minor, order.currency)} delivery</small> : null}
                      </td>
                      <td data-label="Next action">
                        <details className="order-row-disclosure">
                          <summary>{nextActionLabel}</summary>
                          <div className="order-row-disclosure-content">
                        {canUpdateOrders && next && order.payment_status === 'paid'
                          ? <form action={updateOrderStatusAction} className="inline-action">
                              <input type="hidden" name="order_id" value={order.id} />
                              <input type="hidden" name="status" value={next} />
                              <button className="table-action" type="submit">Mark {next}</button>
                            </form>
                          : canUpdateOrders && order.payment_status !== 'paid' && pendingGateway
                            ? <Link href={`/orders/${order.id}/checkout?provider=${pendingGateway}`}>Continue {pendingGateway}</Link>
                            : canUpdateOrders && pendingBankTransfer
                            ? <form action={confirmCommerceBankTransferAction} className="stack-form order-inline-workflow">
                                <strong>Confirm bank transfer</strong>
                                <input type="hidden" name="order_id" value={order.id} />
                                <input type="hidden" name="payment_attempt_id" value={pendingBankTransfer.id} />
                                <label>Bank transaction reference
                                  <input name="bank_reference" minLength={6} maxLength={180} pattern="[A-Za-z0-9][A-Za-z0-9._:/-]{5,179}" autoComplete="off" required placeholder="Reference from your bank statement" />
                                </label>
                                <small>Check the incoming credit in your bank app or statement first. A customer screenshot, SMS or claimed transfer is not proof of receipt.</small>
                                <button className="table-action" type="submit">Record received transfer</button>
                              </form>
                          : canUpdateOrders && order.payment_status !== 'paid' && !pendingAttempt
                              ? <Link href={`/orders/${order.id}/checkout?provider=paystack`}>Payment options</Link>
                              : canUpdateOrders && order.payment_status !== 'paid'
                                ? <span>Awaiting payment confirmation</span>
                                : 'Manager action required'}
                          </div>
                        </details>
                      </td>
                      <td data-label="Courier / tracking">
                        {canUpdateOrders && (order.payment_status === 'paid' || order.payment_status === 'refunded') ? (
                          <details className="order-returns-refunds">
                            <summary>Returns &amp; refunds ({orderRefunds.length + orderReturns.length})</summary>
                            {paidAttempt && refundableMinor > 0 ? <form action={requestCommerceRefundAction} className="stack-form order-inline-workflow">
                              <strong>Request a provider refund</strong>
                              <input type="hidden" name="order_id" value={order.id} />
                              <input type="hidden" name="payment_attempt_id" value={paidAttempt.id} />
                              <input type="hidden" name="idempotency_key" value={randomUUID()} />
                              <label>Amount to refund ({order.currency})
                                <input name="refund_amount" type="number" inputMode="decimal" min="0.01" max={(refundableMinor / 100).toFixed(2)} step="0.01" defaultValue={(refundableMinor / 100).toFixed(2)} required />
                              </label>
                              <label>Reason
                                <input name="refund_reason" minLength={3} maxLength={500} required placeholder="Reason for the refund" />
                              </label>
                              <small>Remaining refundable balance: {formatMinorAmount(refundableMinor, order.currency)}. Provider acceptance is not proof of repayment.</small>
                              <button className="secondary-button" type="submit">Submit refund request</button>
                            </form> : null}
                            {order.status === 'fulfilled' ? <div className="stack-form order-inline-workflow">
                              <strong>Record a customer return</strong>
                              {(order.commerce_order_items ?? []).map((item) => <form action={requestCommerceReturnAction} key={item.id} className="stack-form">
                                <input type="hidden" name="order_item_id" value={item.id} />
                                <strong>{item.title_snapshot} · {item.quantity} sold</strong>
                                <label>Quantity to return
                                  <input name="quantity" type="number" min="1" max={item.quantity} defaultValue="1" required />
                                </label>
                                <label>Reason
                                  <input name="return_reason" minLength={3} maxLength={500} required placeholder="Reason for return" />
                                </label>
                                <button className="table-action" type="submit">Record return request</button>
                              </form>)}
                            </div> : null}
                            {orderRefunds.length ? <div className="stack-form"><strong>Refund history</strong>
                              {orderRefunds.map((refund) => <div key={refund.id}>
                                <span className={'status-pill status-' + refund.status}>{refund.status.replaceAll('_',' ')}</span>
                                <small>{formatMinorAmount(refund.amount_minor, refund.currency)} · {refund.provider} · {refund.reason}</small>
                                {['processing','needs_attention','needs_reconciliation'].includes(refund.status) && (refund.provider_refund_id || refund.provider_refund_reference) ? <form action={reconcileCommerceRefundAction}>
                                  <input type="hidden" name="refund_id" value={refund.id} />
                                  <button className="table-action" type="submit">Check provider status</button>
                                </form> : null}
                              </div>)}
                            </div> : null}
                            {orderReturns.length ? <div className="stack-form"><strong>Return history</strong>
                              {orderReturns.map((item) => <div key={item.id}>
                                <span className={'status-pill status-' + item.status}>{item.status}</span>
                                <small>Quantity: {item.quantity} · {item.reason}</small>
                                {canUpdateOrders && item.status === 'requested' ? <div className="inline-action">
                                  <form action={transitionCommerceReturnAction}>
                                    <input type="hidden" name="return_id" value={item.id} /><input type="hidden" name="status" value="approved" />
                                    <button className="table-action" type="submit">Approve</button>
                                  </form>
                                  <form action={transitionCommerceReturnAction}>
                                    <input type="hidden" name="return_id" value={item.id} /><input type="hidden" name="status" value="rejected" />
                                    <button className="table-action" type="submit">Reject</button>
                                  </form>
                                </div> : null}
                                {canUpdateOrders && item.status === 'approved' ? <form action={transitionCommerceReturnAction} className="stack-form">
                                  <input type="hidden" name="return_id" value={item.id} /><input type="hidden" name="status" value="received" />
                                  <label className="store-builder-toggle"><input type="checkbox" name="restock" value="true" /> Restock received goods</label>
                                  <button className="table-action" type="submit">Confirm goods received</button>
                                </form> : null}
                              </div>)}
                            </div> : null}
                          </details>
                        ) : <small>Refund and return actions require a verified paid order and manager permissions.</small>}
                      </td>
                      <td>
                        {shipment ? (
                          <details className="order-row-disclosure order-delivery-disclosure">
                            <summary>Delivery · {shipmentStatusCopy[shipment.status] ?? shipment.status.replaceAll('_', ' ')}</summary>
                            <div className="order-row-disclosure-content">
                          <div className="stack-form">
                            <strong>{shipment.courier_name || 'Courier shipment'}</strong>
                            <span className={'status-pill status-' + shipment.status}>{shipmentStatusCopy[shipment.status] ?? shipment.status.replaceAll('_', ' ')}</span>
                            <small>{shipment.origin_workspace_id === workspace.id ? 'Merchant pickup' : 'Supplier-origin dropshipping'}</small>
                            <small>Customer delivery fee: {formatMinorAmount(shipment.customer_fee_minor, shipment.currency)}</small>
                            {shipment.provider_cost_minor !== shipment.customer_fee_minor
                              ? <small>Carrier wallet cost: {formatMinorAmount(shipment.provider_cost_minor, shipment.currency)}</small>
                              : null}
                            {shipment.tracking_reference ? <small>Tracking: {shipment.tracking_reference}</small> : null}
                            {shipment.provider_delivered_at && !shipment.handoff_verified_at
                              ? <p className="notice-info">The courier has reported delivery. Final delivery confirmation is waiting for the recipient&apos;s SMS code.</p>
                              : null}
                            {shipment.handoff_verified_at
                              ? <small>Recipient handoff verified: {new Date(shipment.handoff_verified_at).toLocaleString()}</small>
                              : null}
                            {shipment.status === 'out_for_delivery' && canUpdateOrders ? (
                              <form action={verifyShipmentHandoffOtpAction} className="stack-form order-inline-workflow">
                                <input type="hidden" name="shipment_id" value={shipment.id} />
                                <label>Recipient&apos;s six-digit handoff code
                                  <input name="handoff_code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required placeholder="000000" />
                                </label>
                                <small>Verify only after the recipient has physically received the parcel. A successful check marks the shipment delivered.</small>
                                <button className="table-action" type="submit">Verify handoff &amp; mark delivered</button>
                              </form>
                            ) : null}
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
                            </div>
                          </details>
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
