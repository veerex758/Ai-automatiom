import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { canOperatePos } from '@/lib/merchant-permissions';
import { formatMinorAmount } from '@/lib/money';
import PrintReceiptButton from './print-button';

type Props = { params: Promise<{ orderId: string }> };
type ReceiptItem = { id: string; title_snapshot: string; sku_snapshot: string | null; quantity: number; unit_price_minor: number };
type ReceiptPayment = { provider: string; status: string; cash_tendered_minor: number | null; cash_change_minor: number | null; created_at: string };

export const dynamic = 'force-dynamic';

export default async function PosReceiptPage({ params }: Props) {
  const { orderId } = await params;
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canOperatePos(role)) notFound();

  const { data: order, error } = await supabase
    .from('commerce_orders')
    .select('id,order_number,status,payment_status,currency,subtotal_minor,delivery_fee_minor,total_minor,created_at,commerce_order_items(id,title_snapshot,sku_snapshot,quantity,unit_price_minor),commerce_payment_attempts(provider,status,cash_tendered_minor,cash_change_minor,created_at)')
    .eq('id', orderId)
    .eq('workspace_id', workspace.id)
    .maybeSingle();

  if (error || !order) notFound();

  const items = (order.commerce_order_items ?? []) as ReceiptItem[];
  const payments = (order.commerce_payment_attempts ?? []) as ReceiptPayment[];
  const payment = [...payments].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const paid = order.payment_status === 'paid';

  return (
    <main className="receipt-page">
      <div className="receipt-toolbar no-print">
        <Link href="/pos" className="secondary-button">New sale</Link>
        {role !== 'cashier' ? <Link href="/orders" className="secondary-button">All orders</Link> : null}
        <PrintReceiptButton />
      </div>
      <article className="receipt-paper">
        <header className="receipt-header">
          <p className="eyebrow">SALES RECEIPT</p>
          <h1>{workspace.name}</h1>
          <p>{order.order_number}</p>
          <p>{new Date(order.created_at).toLocaleString()}</p>
        </header>
        <div className="receipt-status">
          <strong>{paid ? 'PAID' : 'PAYMENT PENDING'}</strong>
          <span>{String(order.status).toUpperCase()}</span>
        </div>
        <table className="receipt-items">
          <thead><tr><th>Item</th><th>Qty</th><th>Unit</th><th>Total</th></tr></thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>{item.title_snapshot}{item.sku_snapshot ? <small>SKU: {item.sku_snapshot}</small> : null}</td>
                <td>{item.quantity}</td>
                <td>{formatMinorAmount(item.unit_price_minor, order.currency)}</td>
                <td>{formatMinorAmount(item.unit_price_minor * item.quantity, order.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <section className="receipt-total">
          <div><span>Subtotal</span><strong>{formatMinorAmount(order.subtotal_minor, order.currency)}</strong></div>
          {Number(order.delivery_fee_minor ?? 0) > 0 ? <div><span>Delivery</span><strong>{formatMinorAmount(order.delivery_fee_minor, order.currency)}</strong></div> : null}
          <div className="receipt-grand-total"><span>Total</span><strong>{formatMinorAmount(order.total_minor, order.currency)}</strong></div>
        </section>
        <section className="receipt-payment">
          <p><span>Payment method</span><strong>{payment?.provider?.replace('_', ' ') ?? 'Not recorded'}</strong></p>
          <p><span>Payment status</span><strong>{order.payment_status}</strong></p>
          {payment?.cash_tendered_minor !== null && payment?.cash_tendered_minor !== undefined
            ? <p><span>Cash received</span><strong>{formatMinorAmount(payment.cash_tendered_minor, order.currency)}</strong></p>
            : null}
          {payment?.cash_change_minor !== null && payment?.cash_change_minor !== undefined
            ? <p><span>Change</span><strong>{formatMinorAmount(payment.cash_change_minor, order.currency)}</strong></p>
            : null}
        </section>
        <footer className="receipt-footer">
          <p>Thank you for your purchase.</p>
          <small>Receipt generated from the merchant&apos;s recorded order.</small>
        </footer>
      </article>
      <p className="receipt-note no-print">This receipt reflects the saved order and payment record. Pending bank transfers are not marked as paid.</p>
    </main>
  );
}
