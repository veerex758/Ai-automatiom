import Link from 'next/link';
import {
  bookOrderShipmentAction,
  requestOrderShipmentQuoteAction
} from '@/app/actions/shipping';
import { updateOrderStatusAction } from '@/app/actions/merchant';
import { getMerchantContext } from '@/lib/merchant';
import { canManageOrders, canOperatePos } from '@/lib/merchant-permissions';
import { NIGERIAN_STATES } from '@/lib/nigeria-states';
import { formatMinorAmount } from '@/lib/money';
import { createShipbubbleClient } from '@/lib/logistics/shipbubble';

type Props = {
  searchParams: Promise<{
    error?: string;
    created?: string;
    updated?: string;
    shipping?: string;
  }>;
};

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

type PaymentAttemptRow = {
  provider: string;
  status: string;
  provider_reference: string | null;
  created_at: string;
};

type CustomerRow = { email: string | null };

type OrderRow = {
  id: string;
  order_number: string;
  status: string;
  payment_status: string;
  currency: string;
  subtotal_minor: number;
  total_minor: number;
  delivery_fee_minor: number;
  created_at: string;
  commerce_sales_channels?: { display_name: string }[] | null;
  commerce_customers?: CustomerRow | CustomerRow[] | null;
  commerce_order_addresses?: DeliveryAddressRow[] | null;
  commerce_payment_attempts?: PaymentAttemptRow[] | null;
};

type QuoteOption = {
  courier_id: string;
  courier_name: string;
  service_code: string;
  service_type: string;
  customer_price_minor: number;
  provider_charge_minor: number;
  currency: string;
  pickup_eta: string | null;
  delivery_eta: string | null;
};

type ShipmentRow = {
  id: string;
  order_id: string;
  status: string;
  quote_options: QuoteOption[];
  courier_name: string | null;
  tracking_reference: string | null;
  tracking_url: string | null;
  customer_price_minor: number | null;
  provider_charge_minor: number | null;
  currency: string;
};

const shippingMessages: Record<string, string> = {
  permission: 'Only owners, admins and managers can arrange courier delivery.',
  invalid: 'Check the courier form. Phone numbers must include the country code and package measurements must be positive.',
  order_not_ready: 'Courier quotes are available only for paid NGN orders with a saved delivery address.',
  receiver_email: 'Enter a valid customer email address so the carrier can validate the delivery address.',
  dropship_supplier_pickup: 'This order contains supplier-fulfilled dropship items. Courier pickup must be arranged from the supplier, not the reseller store.',
  source_check: 'We could not verify the parcel source for this order, so courier booking has been paused for safety.',
  items: 'The order items could not be loaded for the courier declaration.',
  quote_failed: 'Shipbubble could not validate the addresses or return a usable quote. Check the details and try again.',
  no_ngn_quotes: 'The carrier did not return any NGN courier options for this route.',
  save_failed: 'The courier quotes were returned but could not be saved to this order.',
  not_configured: 'Shipbubble server credentials are not configured. No courier booking was attempted.',
  booking_conflict: 'This quote is no longer available to book. Refresh the order before continuing.',
  booking_review: 'The courier booking result is uncertain. Check the Shipbubble dashboard before attempting another booking; retrying could create a duplicate shipment.',
  booked: 'Courier booking confirmed. Tracking details are now attached to the order.',
  quoted: 'Courier quotes are ready. Choose a service after reviewing the customer quote and Shipbubble wallet cost.'
};

function getCustomer(order: OrderRow): CustomerRow | null {
  return Array.isArray(order.commerce_customers)
    ? order.commerce_customers[0] ?? null
    : order.commerce_customers ?? null;
}

function getDelivery(order: OrderRow): DeliveryAddressRow | null {
  return order.commerce_order_addresses?.[0] ?? null;
}

export default async function OrdersPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, user, role } = await getMerchantContext();
  const canUpdateOrders = canManageOrders(role);
  const canCreatePosSale = canOperatePos(role);

  const ordersResult = await supabase
    .from('commerce_orders')
    .select('id,order_number,status,payment_status,currency,subtotal_minor,total_minor,delivery_fee_minor,created_at,commerce_sales_channels(display_name),commerce_customers(email),commerce_order_addresses(recipient_name,phone,address_line1,address_line2,city,region,postal_code,country_code),commerce_payment_attempts(provider,status,provider_reference,created_at)')
    .eq('workspace_id', workspace.id)
    .order('created_at', { ascending: false })
    .limit(100);

  const orderIds = (ordersResult.data ?? []).map((order) => order.id);
  let dropshipOrderIds = new Set<string>();
  let dropshipSourceCheckAvailable = true;

  if (canUpdateOrders && orderIds.length) {
    const { data: orderLines, error: orderLinesError } = await supabase
      .from('commerce_order_items')
      .select('order_id,variant_id')
      .eq('workspace_id', workspace.id)
      .in('order_id', orderIds);

    if (orderLinesError) {
      dropshipSourceCheckAvailable = false;
    } else {
      const variantIds = [...new Set((orderLines ?? []).map((line) => line.variant_id))];
      if (variantIds.length) {
        const { data: imports, error: importsError } = await supabase
          .from('commerce_dropship_imports')
          .select('reseller_variant_id')
          .eq('reseller_workspace_id', workspace.id)
          .in('reseller_variant_id', variantIds);

        if (importsError) {
          dropshipSourceCheckAvailable = false;
        } else {
          const importedVariants = new Set((imports ?? []).map((item) => item.reseller_variant_id));
          dropshipOrderIds = new Set(
            (orderLines ?? [])
              .filter((line) => importedVariants.has(line.variant_id))
              .map((line) => line.order_id)
          );
        }
      }
    }
  }

  const { data: shipmentData } = canUpdateOrders
    ? await supabase.rpc('get_commerce_shipments', { p_workspace_id: workspace.id })
    : { data: null };

  const shipments = Array.isArray(shipmentData) ? shipmentData as ShipmentRow[] : [];
  const shipmentByOrder = new Map(shipments.map((shipment) => [shipment.order_id, shipment]));

  let shipbubbleConfigured = Boolean(process.env.SHIPBUBBLE_API_KEY);
  let categories: { category_id: number; category: string }[] = [];
  if (shipbubbleConfigured && canUpdateOrders) {
    try {
      categories = await createShipbubbleClient().listPackageCategories();
      if (!categories.length) shipbubbleConfigured = false;
    } catch {
      shipbubbleConfigured = false;
    }
  }

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const defaultPickupDate = tomorrow.toISOString().slice(0, 10);

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">SALES OPERATIONS</p>
          <h1>Orders</h1>
          <p className="muted">Track customer orders, payment confirmation and Nigerian delivery.</p>
        </div>
        {canCreatePosSale ? <Link className="primary-button link-button" href="/pos">＋ New order</Link> : null}
      </div>

      {params.error ? <p className="notice-error">That order action could not be completed. Check the order state and try again.</p> : null}
      {params.created ? <p className="notice-success">Order created successfully.</p> : null}
      {params.updated ? <p className="notice-success">Order status updated.</p> : null}
      {params.shipping && shippingMessages[params.shipping]
        ? <p className={params.shipping === 'booked' || params.shipping === 'quoted' ? 'notice-success' : 'notice-error'}>{shippingMessages[params.shipping]}</p>
        : null}

      <section className="surface-card">
        <div className="section-heading">
          <div>
            <h2>All orders</h2>
            <p className="muted">{ordersResult.data?.length ?? 0} latest orders</p>
          </div>
        </div>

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
                  const delivery = canUpdateOrders ? getDelivery(order) : null;
                  const customer = getCustomer(order);
                  const shipment = shipmentByOrder.get(order.id);
                  const isDropshipOrder = dropshipOrderIds.has(order.id);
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
                            ? <Link href={'/orders/' + order.id + '/checkout?provider=' + pendingGateway}>Continue {pendingGateway}</Link>
                            : canUpdateOrders && order.payment_status !== 'paid' && !pendingAttempt
                              ? <Link href={'/orders/' + order.id + '/checkout?provider=paystack'}>Payment options</Link>
                              : canUpdateOrders && order.payment_status !== 'paid'
                                ? <span>Awaiting payment confirmation</span>
                                : 'Manager action required'}
                      </td>
                      <td>
                        {shipment?.status === 'booked' || shipment?.status === 'picked_up' || shipment?.status === 'in_transit' || shipment?.status === 'delivered'
                          ? <div className="stack-form">
                              <strong>{shipment.courier_name ?? 'Shipbubble courier'}</strong>
                              <span className="status-pill status-processing">{shipment.status.replace('_', ' ')}</span>
                              {shipment.tracking_reference ? <small>Tracking: {shipment.tracking_reference}</small> : null}
                              {shipment.customer_price_minor !== null ? <small>Courier quote: {formatMinorAmount(Number(shipment.customer_price_minor), 'NGN')}</small> : null}
                              {shipment.provider_charge_minor !== null ? <small>Shipbubble wallet cost: {formatMinorAmount(Number(shipment.provider_charge_minor), 'NGN')}</small> : null}
                              {shipment.tracking_url ? <a className="table-action" href={shipment.tracking_url} target="_blank" rel="noreferrer">Track shipment</a> : <small>Tracking link not supplied yet.</small>}
                            </div>
                          : shipment?.status === 'cancelled'
                            ? <span>Courier shipment cancelled</span>
                            : shipment?.status === 'booking_unknown' || shipment?.status === 'booking'
                              ? <p className="notice-error">Booking needs provider review. Do not retry until Shipbubble confirms the outcome.</p>
                              : shipment?.status === 'quoted'
                                ? <div className="stack-form">
                                    <strong>Courier quotes</strong>
                                    {shipment.quote_options.map((option) => (
                                      <div className="surface-card" key={option.service_code + ':' + option.courier_id}>
                                        <strong>{option.courier_name}</strong>
                                        <small>{option.service_type} · {option.delivery_eta ?? 'Delivery estimate unavailable'}</small>
                                        <small>Customer courier quote: {formatMinorAmount(Number(option.customer_price_minor), 'NGN')}</small>
                                        <small>Shipbubble wallet cost: {formatMinorAmount(Number(option.provider_charge_minor), 'NGN')}</small>
                                        <form action={bookOrderShipmentAction}>
                                          <input type="hidden" name="shipment_id" value={shipment.id} />
                                          <input type="hidden" name="service_code" value={option.service_code} />
                                          <input type="hidden" name="courier_id" value={option.courier_id} />
                                          <button className="table-action" type="submit">Book this courier</button>
                                        </form>
                                      </div>
                                    ))}
                                  </div>
                                : delivery && order.payment_status === 'paid' && order.currency === 'NGN' && canUpdateOrders
                                  ? !dropshipSourceCheckAvailable
                                    ? <small>Supplier-origin check unavailable. Courier booking is paused until this order source can be verified.</small>
                                    : isDropshipOrder
                                      ? <small>Supplier-origin dropshipping parcel. Dispatch and tracking are managed by the supplier in Dropshipping; do not book pickup from the reseller address.</small>
                                      : shipbubbleConfigured
                                    ? <details>
                                        <summary>Get Shipbubble quotes</summary>
                                        <form action={requestOrderShipmentQuoteAction} className="stack-form">
                                          <input type="hidden" name="order_id" value={order.id} />
                                          <label>Customer email
                                            <input name="receiver_email" type="email" required defaultValue={customer?.email ?? ''} />
                                          </label>
                                          <label>Pickup contact name
                                            <input name="sender_name" required minLength={2} maxLength={120} defaultValue={workspace.name} />
                                          </label>
                                          <label>Pickup email
                                            <input name="sender_email" type="email" required defaultValue={user.email ?? ''} />
                                          </label>
                                          <label>Pickup phone (include +234)
                                            <input name="sender_phone" type="tel" required placeholder="+2348012345678" />
                                          </label>
                                          <label>Pickup street address
                                            <input name="sender_address" required minLength={5} maxLength={180} placeholder="Building, street and area" />
                                          </label>
                                          <div className="form-grid">
                                            <label>Pickup city
                                              <input name="sender_city" required maxLength={80} />
                                            </label>
                                            <label>Pickup state
                                              <select name="sender_state" required defaultValue="FCT">
                                                {NIGERIAN_STATES.map(([code, label]) => <option value={code} key={code}>{label}</option>)}
                                              </select>
                                            </label>
                                          </div>
                                          <label>Pickup date
                                            <input name="pickup_date" type="date" required min={defaultPickupDate} defaultValue={defaultPickupDate} />
                                          </label>
                                          <label>Parcel category
                                            <select name="category_id" required defaultValue={String(categories[0]?.category_id ?? '')}>
                                              {categories.map((category) => <option value={category.category_id} key={category.category_id}>{category.category}</option>)}
                                            </select>
                                          </label>
                                          <p className="fine-print">Enter the packed parcel measurements, not the product dimensions.</p>
                                          <div className="form-grid">
                                            <label>Weight (kg)
                                              <input name="weight_kg" type="number" min="0.01" max="1000" step="0.001" required />
                                            </label>
                                            <label>Length (cm)
                                              <input name="length_cm" type="number" min="0.1" max="300" step="0.1" required />
                                            </label>
                                            <label>Width (cm)
                                              <input name="width_cm" type="number" min="0.1" max="300" step="0.1" required />
                                            </label>
                                            <label>Height (cm)
                                              <input name="height_cm" type="number" min="0.1" max="300" step="0.1" required />
                                            </label>
                                          </div>
                                          <button className="primary-button" type="submit">Get live courier quotes</button>
                                          <small>Quotes are requested from Shipbubble. Booking a courier may debit your Shipbubble wallet.</small>
                                        </form>
                                      </details>
                                    : <small>Shipbubble credentials or package categories are unavailable. Use your existing manual fulfilment process until courier integration is configured.</small>
                                  : <small>Courier booking becomes available after payment is verified and a delivery address is saved.</small>}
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
            <strong>No orders yet</strong>
            <p>Start an order from POS or capture one from WhatsApp/social.</p>
            {canCreatePosSale ? <Link href="/pos">Create an order</Link> : <span>Contact a workspace manager to record a sale.</span>}
          </div>
        )}
      </section>
    </>
  );
}
