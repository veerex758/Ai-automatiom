import Link from 'next/link';
import { getMerchantContext } from '@/lib/merchant';
import { formatMinorAmount } from '@/lib/money';

type RecentOrder = { id: string; order_number: string; status: string; payment_status: string; total_minor: number; currency: string; created_at: string };

type RecentOrder = { id: string; order_number: string; status: string; payment_status: string; total_minor: number; currency: string; created_at: string };

export default async function DashboardPage() {
  const { supabase, workspace } = await getMerchantContext();

  const [orders, products, customers, sales, recent] = await Promise.all([
    supabase.from('commerce_orders').select('id', { count: 'exact', head: true }).eq('workspace_id', workspace.id),
    supabase.from('commerce_products').select('id', { count: 'exact', head: true }).eq('workspace_id', workspace.id).neq('status', 'archived'),
    supabase.from('commerce_customers').select('id', { count: 'exact', head: true }).eq('workspace_id', workspace.id),
    supabase.from('commerce_orders').select('total_minor').eq('workspace_id', workspace.id).eq('payment_status', 'paid'),
    supabase.from('commerce_orders').select('id, order_number, status, payment_status, total_minor, currency, created_at').eq('workspace_id', workspace.id).order('created_at', { ascending: false }).limit(6)
  ]);

  const totalSales = (sales.data ?? []).reduce((sum: number, order: { total_minor: number }) => sum + Number(order.total_minor ?? 0), 0);
  const metrics = [
    { label: 'Paid sales', value: formatMinorAmount(totalSales, workspace.default_currency), note: 'Verified paid orders' },
    { label: 'Orders', value: String(orders.count ?? 0), note: 'Across your channels' },
    { label: 'Products', value: String(products.count ?? 0), note: 'Active and draft products' },
    { label: 'Customers', value: String(customers.count ?? 0), note: 'Your customer list' }
  ];

  return (
    <>
      <div className="page-heading">
        <div><p className="eyebrow">BUSINESS OVERVIEW</p><h1>Good to see you.</h1><p className="muted">Here’s the pulse of {workspace.name}.</p></div>
        <Link className="primary-button link-button" href="/products">＋ Add product</Link>
      </div>
      <section className="metric-grid">
        {metrics.map((metric) => <article className="metric-card" key={metric.label}><span>{metric.label}</span><strong>{metric.value}</strong><small>{metric.note}</small></article>)}
      </section>
      <div className="dashboard-grid">
        <section className="surface-card">
          <div className="section-heading"><div><h2>Recent orders</h2><p className="muted">Latest activity across your business.</p></div><Link href="/orders">View all ↗</Link></div>
          {recent.data?.length ? <div className="table-wrap"><table><thead><tr><th>Order</th><th>Status</th><th>Payment</th><th>Total</th></tr></thead><tbody>
            {recent.data.map((order: RecentOrder) => <tr key={order.id}><td><Link href="/orders">{order.order_number}</Link><small>{new Date(order.created_at).toLocaleDateString()}</small></td><td><span className={`status-pill status-${order.status}`}>{order.status}</span></td><td>{order.payment_status}</td><td>{formatMinorAmount(order.total_minor, order.currency)}</td></tr>)}
          </tbody></table></div> : <div className="empty-state"><span className="empty-icon">↗</span><strong>No orders yet</strong><p>Your next sale will appear here.</p><Link href="/pos">Create your first order</Link></div>}
        </section>
        <section className="surface-card">
          <div className="section-heading"><div><h2>Ready when you are</h2><p className="muted">Your day-to-day tools.</p></div></div>
          <div className="quick-links">
            <Link href="/products"><span>◇</span><div><strong>Build your catalogue</strong><small>Add products, prices and stock.</small></div><b>↗</b></Link>
            <Link href="/customers"><span>♙</span><div><strong>Know your customers</strong><small>Keep buyer details in one place.</small></div><b>↗</b></Link>
            <Link href="/pos"><span>▣</span><div><strong>Record a sale</strong><small>Take an in-person or social order.</small></div><b>↗</b></Link>
            <Link href="/stores"><span>⌂</span><div><strong>Set up your channels</strong><small>Organise online, social and POS sales.</small></div><b>↗</b></Link>
          </div>
        </section>
      </div>
    </>
  );
}
