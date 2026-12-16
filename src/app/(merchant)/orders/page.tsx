import Link from 'next/link';
import { updateOrderStatusAction } from '@/app/actions/merchant';
import { getMerchantContext } from '@/lib/merchant';
import { canManageOrders, canOperatePos } from '@/lib/merchant-permissions';
import { formatMinorAmount } from '@/lib/money';

type Props = { searchParams: Promise<{ error?: string; created?: string; updated?: string }> };
type DeliveryAddressRow = { recipient_name: string; phone: string; address_line1: string; address_line2: string | null; city: string; region: string; postal_code: string | null; country_code: string };
type PaymentAttemptRow = { provider: string; status: string; provider_reference: string | null; created_at: string };
type OrderRow = { id: string; order_number: string; status: string; payment_status: string; currency: string; total_minor: number; delivery_fee_minor: number; created_at: string; commerce_sales_channels?: { display_name: string }[] | null; commerce_order_addresses?: DeliveryAddressRow[] | null; commerce_payment_attempts?: PaymentAttemptRow[] | null };

export default async function OrdersPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  const canUpdateOrders = canManageOrders(role);
  const canCreatePosSale = canOperatePos(role);
  const orders = await supabase.from('commerce_orders').select('id,order_number,status,payment_status,currency,total_minor,delivery_fee_minor,created_at,commerce_sales_channels(display_name),commerce_order_addresses(recipient_name,phone,address_line1,address_line2,city,region,postal_code,country_code),commerce_payment_attempts(provider,status,provider_reference,created_at)').eq('workspace_id', workspace.id).order('created_at', { ascending: false }).limit(100);

  return (
    <>
      <div className="page-heading"><div><p className="eyebrow">SALES OPERATIONS</p><h1>Orders</h1><p className="muted">Track incoming orders, payment state and fulfilment.</p></div>{canCreatePosSale ? <Link className="primary-button link-button" href="/pos">＋ New order</Link> : null}</div>
      {params.error ? <p className="notice-error">That order action could not be completed. Check the order state and try again.</p> : null}
      {params.created ? <p className="notice-success">Order created successfully.</p> : null}
      {params.updated ? <p className="notice-success">Order status updated.</p> : null}
      <section className="surface-card">
        <div className="section-heading"><div><h2>All orders</h2><p className="muted">{orders.data?.length ?? 0} latest orders</p></div></div>
        {orders.data?.length ? <div className="table-wrap"><table><thead><tr><th>Order</th><th>Channel</th><th>Order status</th><th>Payment</th><th>Total</th><th>Next action</th></tr></thead><tbody>
          {orders.data.map((order: OrderRow) => {
            const next = order.status === 'pending' ? 'confirmed' : order.status === 'confirmed' ? 'processing' : order.status === 'processing' ? 'fulfilled' : null;
            const delivery = canUpdateOrders ? order.commerce_order_addresses?.[0] : undefined;
            const pendingAttempt = [...(order.commerce_payment_attempts ?? [])]
              .filter((attempt) => attempt.status === 'pending')
              .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
            const pendingGateway = pendingAttempt?.provider === 'paystack' || pendingAttempt?.provider === 'flutterwave'
              ? pendingAttempt.provider
              : null;
            return <tr key={order.id}>
              <td>
                <strong>{order.order_number}</strong>
                <small>{new Date(order.created_at).toLocaleString()}</small>
                {delivery ? <small>Ship to: {delivery.recipient_name}, {delivery.address_line1}, {delivery.city}, {delivery.region}</small> : null}
              </td>
              <td>{order.commerce_sales_channels?.[0]?.display_name ?? 'Sales channel'}</td>
              <td><span className={`status-pill status-${order.status}`}>{order.status}</span></td>
              <td>{order.payment_status}</td>
              <td>{formatMinorAmount(order.total_minor, order.currency)}{order.delivery_fee_minor > 0 ? <small>Includes {formatMinorAmount(order.delivery_fee_minor, order.currency)} delivery</small> : null}</td>
              <td>{canUpdateOrders && next && order.payment_status === 'paid' ? <form action={updateOrderStatusAction} className="inline-action"><input type="hidden" name="order_id" value={order.id} /><input type="hidden" name="status" value={next} /><button className="table-action" type="submit">Mark {next}</button></form> : canUpdateOrders && order.payment_status !== 'paid' && pendingGateway ? <Link href={`/orders/${order.id}/checkout?provider=${pendingGateway}`}>Continue {pendingGateway}</Link> : canUpdateOrders && order.payment_status !== 'paid' && !pendingAttempt ? <Link href={`/orders/${order.id}/checkout?provider=paystack`}>Payment options</Link> : canUpdateOrders && order.payment_status !== 'paid' ? <span>Awaiting payment confirmation</span> : 'Manager action required'}</td>
            </tr>;
          })}
        </tbody></table></div> : <div className="empty-state"><span className="empty-icon">↗</span><strong>No orders yet</strong><p>Start an order from POS or capture one from WhatsApp/social.</p>{canCreatePosSale ? <Link href="/pos">Create an order</Link> : <span>Contact a workspace manager to record a sale.</span>}</div>}
      </section>
    </>
  );
}
