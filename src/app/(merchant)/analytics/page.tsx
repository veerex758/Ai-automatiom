import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getMerchantContext } from '@/lib/merchant';
import { canManageOrders } from '@/lib/merchant-permissions';
import { formatMinorAmount } from '@/lib/money';
import { buildMerchantAnalytics, type AnalyticsOrder, type AnalyticsOrderItem } from '@/lib/merchant-analytics';

export const dynamic = 'force-dynamic';

function formatDate(date: string) {
  return new Date(date + 'T00:00:00.000Z').toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function formatChange(value: number | null) {
  if (value === null) return 'No previous-period baseline';
  const rounded = Math.round(Math.abs(value) * 10) / 10;
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${rounded}% vs previous 30 days`;
}

export default async function AnalyticsPage() {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageOrders(role)) redirect('/dashboard');

  const now = new Date();
  const currentStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const previousStart = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
  const [orderResult, inventoryResult] = await Promise.all([
    supabase.from('commerce_orders')
      .select('id,customer_id,channel_id,status,payment_status,currency,total_minor,created_at,commerce_sales_channels(display_name)', { count: 'exact' })
      .eq('workspace_id', workspace.id)
      .gte('created_at', previousStart.toISOString())
      .lt('created_at', now.toISOString())
      .order('created_at', { ascending: true })
      .limit(5000),
    supabase.from('commerce_inventory_levels')
      .select('variant_id,quantity_on_hand,quantity_reserved', { count: 'exact' })
      .eq('workspace_id', workspace.id)
      .limit(10000)
  ]);

  const orders = (orderResult.data ?? []) as AnalyticsOrder[];
  const itemResult = await supabase.from('commerce_order_items')
    .select('order_id,title_snapshot,quantity,unit_price_minor', { count: 'exact' })
    .eq('workspace_id', workspace.id)
    .gte('created_at', currentStart.toISOString())
    .lt('created_at', now.toISOString())
    .limit(10000);

  const analytics = buildMerchantAnalytics(orders, (itemResult.data ?? []) as AnalyticsOrderItem[], workspace.default_currency, now);
  const maxDailyRevenue = Math.max(1, ...analytics.dailyRevenue.map((day) => day.revenueMinor));
  const maxChannelRevenue = Math.max(1, ...analytics.channels.map((channel) => channel.revenueMinor));
  const inventory = (inventoryResult.data ?? []) as Array<{ variant_id: string; quantity_on_hand: number; quantity_reserved: number }>;
  const lowStockVariants = new Set(inventory.filter((level) => level.quantity_on_hand - level.quantity_reserved <= 3).map((level) => level.variant_id)).size;
  const hasQueryError = Boolean(orderResult.error || itemResult.error || inventoryResult.error);
  const resultTruncated = (orderResult.count ?? 0) > orders.length
    || (itemResult.count ?? 0) > (itemResult.data?.length ?? 0)
    || (inventoryResult.count ?? 0) > inventory.length;

  return (
    <>
      <div className="page-heading">
        <div><p className="eyebrow">MERCHANT INTELLIGENCE</p><h1>Analytics</h1><p className="muted">Paid revenue, sales mix and product performance for {workspace.name}.</p></div>
        <Link className="secondary-button" href="/orders">View orders ↗</Link>
      </div>
      {hasQueryError ? <p className="notice-error">Some analytics data could not be loaded. The figures below may be incomplete; refresh after your workspace database is available.</p> : null}
      {resultTruncated ? <p className="notice-info">A reporting query reached its safety limit. Figures are based on the available recent records and should not be treated as a complete period total.</p> : null}
      <div className="analytics-period-note"><span className="status-dot" /> Last 30 days</div>
      <section className="metric-grid analytics-metrics" aria-label="Merchant performance summary">
        <article className="metric-card"><span>Paid revenue</span><strong>{formatMinorAmount(analytics.current.revenueMinor, analytics.currency)}</strong><small>{formatChange(analytics.revenueChangePercent)}</small></article>
        <article className="metric-card"><span>Paid orders</span><strong>{analytics.current.paidOrders.toLocaleString('en-NG')}</strong><small>{analytics.previous.paidOrders} in the previous 30 days</small></article>
        <article className="metric-card"><span>Average order value</span><strong>{formatMinorAmount(analytics.current.averageOrderMinor, analytics.currency)}</strong><small>Based on verified paid orders</small></article>
        <article className="metric-card"><span>Repeat purchasers</span><strong>{analytics.current.repeatCustomers.toLocaleString('en-NG')}</strong><small>Customers with 2+ paid orders in this period</small></article>
      </section>

      <div className="analytics-content-grid">
        <section className="surface-card analytics-panel">
          <div className="section-heading"><div><h2>Daily paid revenue</h2><p className="muted">Daily totals in {analytics.currency}; unpaid and failed orders are excluded.</p></div></div>
          <div className="analytics-chart" role="img" aria-label="Daily paid revenue over the last 30 days">
            {analytics.dailyRevenue.map((day, index) => {
              const height = day.revenueMinor > 0 ? Math.max(3, (day.revenueMinor / maxDailyRevenue) * 100) : 0;
              return <div className="analytics-chart-day" key={day.date} title={`${formatDate(day.date)}: ${formatMinorAmount(day.revenueMinor, analytics.currency)} · ${day.orderCount} orders`}>
                <div className="analytics-chart-track"><span className={day.revenueMinor > 0 ? 'analytics-chart-bar has-value' : 'analytics-chart-bar'} style={{ height: `${height}%` }} /></div>
                <small>{index % 5 === 0 || index === 29 ? formatDate(day.date).split(' ')[0] : ''}</small>
              </div>;
            })}
          </div>
          <div className="analytics-chart-footer"><span>{formatDate(analytics.dailyRevenue[0]?.date ?? currentStart.toISOString().slice(0, 10))}</span><span>{formatDate(analytics.dailyRevenue[29]?.date ?? now.toISOString().slice(0, 10))}</span></div>
        </section>

        <section className="surface-card analytics-panel">
          <div className="section-heading"><div><h2>Sales by channel</h2><p className="muted">Verified paid orders attributed to each channel.</p></div></div>
          {analytics.channels.length ? <div className="analytics-ranked-list">{analytics.channels.map((channel) => <div className="analytics-ranked-item" key={channel.name}>
            <div className="analytics-ranked-heading"><strong>{channel.name}</strong><span>{formatMinorAmount(channel.revenueMinor, analytics.currency)}</span></div>
            <div className="analytics-rank-track"><span style={{ width: `${Math.max(2, (channel.revenueMinor / maxChannelRevenue) * 100)}%` }} /></div>
            <small>{channel.paidOrders} paid {channel.paidOrders === 1 ? 'order' : 'orders'}</small>
          </div>)}</div> : <div className="empty-state"><strong>No paid channel sales yet</strong><p>Channel performance appears after your first verified sale.</p></div>}
        </section>
      </div>

      <div className="analytics-content-grid analytics-secondary-grid">
        <section className="surface-card analytics-panel">
          <div className="section-heading"><div><h2>Top-selling products</h2><p className="muted">Ranked by paid line-item revenue.</p></div><Link href="/products">Catalogue ↗</Link></div>
          {analytics.topProducts.length ? <div className="table-wrap"><table><thead><tr><th>Product</th><th>Units</th><th>Revenue</th></tr></thead><tbody>
            {analytics.topProducts.map((product) => <tr key={product.title}><td><strong>{product.title}</strong></td><td>{product.units.toLocaleString('en-NG')}</td><td>{formatMinorAmount(product.revenueMinor, analytics.currency)}</td></tr>)}
          </tbody></table></div> : <div className="empty-state"><strong>No product sales to rank</strong><p>Products appear after paid orders contain line items.</p></div>}
        </section>

        <section className="surface-card analytics-panel">
          <div className="section-heading"><div><h2>Operations signals</h2><p className="muted">Early warning indicators from your current period.</p></div><Link href="/inventory">Inventory ↗</Link></div>
          <div className="analytics-signal-list">
            <div><span>Cancelled orders</span><strong>{analytics.current.cancelledOrders}</strong><small>{(analytics.current.cancellationRate * 100).toFixed(1)}% of all orders in the period</small></div>
            <div><span>Low-stock variants</span><strong>{lowStockVariants}</strong><small>Available quantity at or below 3 across tracked locations</small></div>
            <div><span>Previous-period revenue</span><strong>{formatMinorAmount(analytics.previous.revenueMinor, analytics.currency)}</strong><small>{analytics.previous.paidOrders} verified paid orders</small></div>
          </div>
        </section>
      </div>
      <p className="fine-print">Revenue includes only orders marked paid by the Commerce payment ledger and uses the workspace currency. Repeat purchasers are customers with more than one paid order within this 30-day window. These figures are operational reporting, not audited financial statements.</p>
    </>
  );
}
