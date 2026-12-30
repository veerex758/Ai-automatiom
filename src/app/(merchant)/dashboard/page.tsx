import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { formatMinorAmount } from '@/lib/money';
import { buildMerchantAnalytics, type AnalyticsOrder, type AnalyticsOrderItem } from '@/lib/merchant-analytics';
import {
  canAccessCrm, canManageCatalogue, canManageInventory, canManageOrders,
  canManageStores, canOperatePos, canReadReports
} from '@/lib/merchant-permissions';

type RecentOrder = {
  id: string; order_number: string; status: string; payment_status: string;
  total_minor: number; currency: string; created_at: string;
};
type StoreRow = { id: string; name: string; slug: string; status: string };
type InventoryRow = { variant_id: string; quantity_on_hand: number; quantity_reserved: number };

const DAY_MS = 24 * 60 * 60 * 1000;

function formatDate(value: string) {
  return new Date(value + 'T00:00:00.000Z').toLocaleDateString('en-NG', {
    day: 'numeric', month: 'short', timeZone: 'UTC'
  });
}

function formatOrderDate(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Date unavailable';
  return date.toLocaleString('en-NG', {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos'
  });
}

function revenueChangeLabel(value: number | null) {
  if (value === null) return 'No previous-period baseline';
  return (value > 0 ? '+' : value < 0 ? '−' : '') +
    Math.round(Math.abs(value) * 10) / 10 + '% vs previous 30 days';
}

export default async function DashboardPage() {
  const { supabase, workspace, accountId, businessId, role, user } = await getMerchantContext();
  if (role === 'cashier') redirect('/pos');

  const now = new Date();
  const currentStart = new Date(now.getTime() - 30 * DAY_MS);
  const previousStart = new Date(now.getTime() - 60 * DAY_MS);
  const reports = canReadReports(role);
  const ordersAccess = canManageOrders(role);
  const customersAccess = canAccessCrm(role);
  const storesAccess = canManageStores(role) || ordersAccess;
  const inventoryAccess = canManageInventory(role);

  const [salesResult, itemsResult, productsResult, customersResult, recentResult, storesResult, inventoryResult] = await Promise.all([
    reports ? supabase.from('commerce_orders')
      .select('id,customer_id,channel_id,status,payment_status,currency,total_minor,created_at,commerce_sales_channels(display_name)', { count: 'exact' })
      .eq('workspace_id', workspace.id).gte('created_at', previousStart.toISOString())
      .lt('created_at', now.toISOString()).order('created_at', { ascending: false }).limit(5000) : Promise.resolve(null),
    reports ? supabase.from('commerce_order_items')
      .select('order_id,title_snapshot,quantity,unit_price_minor', { count: 'exact' })
      .eq('workspace_id', workspace.id).gte('created_at', currentStart.toISOString())
      .lt('created_at', now.toISOString()).limit(10000) : Promise.resolve(null),
    supabase.from('commerce_products').select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspace.id).neq('status', 'archived'),
    customersAccess ? supabase.from('commerce_customers').select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspace.id) : Promise.resolve(null),
    ordersAccess ? supabase.from('commerce_orders')
      .select('id,order_number,status,payment_status,total_minor,currency,created_at')
      .eq('workspace_id', workspace.id).order('created_at', { ascending: false }).limit(6) : Promise.resolve(null),
    storesAccess ? supabase.from('commerce_stores').select('id,name,slug,status', { count: 'exact' })
      .eq('workspace_id', workspace.id).order('created_at', { ascending: false }).limit(100) : Promise.resolve(null),
    inventoryAccess ? supabase.from('commerce_inventory_levels')
      .select('variant_id,quantity_on_hand,quantity_reserved', { count: 'exact' })
      .eq('workspace_id', workspace.id).order('updated_at', { ascending: false }).limit(1000) : Promise.resolve(null)
  ]);

  const saleRows = salesResult && !salesResult.error ? (salesResult.data ?? []) as AnalyticsOrder[] : [];
  const itemRows = itemsResult && !itemsResult.error ? (itemsResult.data ?? []) as AnalyticsOrderItem[] : [];
  const analytics = salesResult && !salesResult.error
    ? buildMerchantAnalytics(saleRows, itemRows, workspace.default_currency, now) : null;
  const salesTruncated = Boolean(salesResult && !salesResult.error && (salesResult.count ?? 0) > saleRows.length);
  const itemsTruncated = Boolean(itemsResult && !itemsResult.error && (itemsResult.count ?? 0) > itemRows.length);

  const inventoryRows = inventoryResult && !inventoryResult.error ? (inventoryResult.data ?? []) as InventoryRow[] : [];
  const lowStockVariants = new Set(inventoryRows
    .filter((row) => Number(row.quantity_on_hand) - Number(row.quantity_reserved) <= 3)
    .map((row) => row.variant_id));
  const inventoryTruncated = Boolean(inventoryResult && !inventoryResult.error &&
    (inventoryResult.count ?? 0) > inventoryRows.length);

  const rawName = typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name.trim() : '';
  const firstName = rawName.split(/\s+/)[0];
  const metrics = [
    ...(reports ? [
      { label: 'Paid sales · 30 days', value: analytics ? formatMinorAmount(analytics.current.revenueMinor, analytics.currency) : 'Unavailable',
        note: analytics ? revenueChangeLabel(analytics.revenueChangePercent) : 'Verified sales data could not be loaded' },
      { label: 'Paid orders · 30 days', value: analytics ? analytics.current.paidOrders.toLocaleString('en-NG') : 'Unavailable',
        note: 'Verified by Commerce payment records' }
    ] : []),
    { label: 'Products', value: productsResult.error ? 'Unavailable' : (productsResult.count ?? 0).toLocaleString('en-NG'),
      note: 'Non-archived catalogue products' },
    ...(customersAccess ? [{ label: 'Customers', value: customersResult?.error ? 'Unavailable' :
      (customersResult?.count ?? 0).toLocaleString('en-NG'), note: 'Customer records in this business' }] : [])
  ];

  const daily = analytics?.dailyRevenue ?? [];
  const maxDaily = Math.max(1, ...daily.map((day) => day.revenueMinor));
  const stores = storesResult && !storesResult.error ? (storesResult.data ?? []) as StoreRow[] : [];
  const activeStores = stores.filter((store) => store.status === 'active');
  const storesTruncated = Boolean(storesResult && !storesResult.error && (storesResult.count ?? 0) > stores.length);
  const recentOrders = recentResult && !recentResult.error ? (recentResult.data ?? []) as RecentOrder[] : [];
  const quickActions = [
    ...(canManageCatalogue(role) ? [{ href: '/products/new', icon: '＋', title: 'Add a product', description: 'Create a listing, set its price and organise variants.' }] : []),
    ...(ordersAccess ? [{ href: '/orders', icon: '▤', title: 'Manage orders', description: 'Review purchases and fulfilment.' }] : []),
    ...(canOperatePos(role) ? [{ href: '/pos', icon: '▣', title: 'Record a sale', description: 'Create an in-person sale through POS.' }] : []),
    ...(canManageStores(role) ? [{ href: '/store-builder', icon: '✦', title: 'Build your storefront', description: 'Open the guided editor and AI assistant.' }] : []),
    ...(reports ? [{ href: '/analytics', icon: '▥', title: 'View analytics', description: 'Explore channel, product and sales performance.' }] : [])
  ];

  return (
    <>
      <div className="page-heading dashboard-heading">
        <div>
          <p className="eyebrow">YOUR BUSINESS AT A GLANCE</p>
          <h1>{firstName ? 'Welcome back, ' + firstName + '.' : 'Welcome back.'}</h1>
          <p className="muted">Here is what is happening across {workspace.name}.</p>
        </div>
        <div className="dashboard-heading-actions">
          {canManageCatalogue(role) ? <Link className="primary-button link-button" href="/products/new">＋ Add product</Link> : null}
          {reports ? <span className="dashboard-period"><span className="status-dot" /> Last 30 days</span> : null}
        </div>
      </div>

      <section className="metric-grid dashboard-metrics" aria-label="Business overview">
        {metrics.map((metric) => <article className="metric-card" key={metric.label}>
          <span>{metric.label}</span><strong>{metric.value}</strong><small>{metric.note}</small>
        </article>)}
      </section>

      <div className="dashboard-primary-grid">
        {reports ? <section className="surface-card dashboard-sales-card">
          <div className="section-heading">
            <div><h2>Sales overview</h2><p className="muted">Daily verified paid sales in {workspace.default_currency}.</p></div>
            <Link href="/analytics">View analytics ↗</Link>
          </div>
          {salesResult?.error ? <div className="empty-state dashboard-data-state">
            <strong>Sales data is unavailable</strong><p>Commerce could not load reporting records. Sales have not been assumed to be zero.</p>
          </div> : <>
            <div className="analytics-chart dashboard-sales-chart" role="img" aria-label="Daily verified paid sales over the last 30 days">
              {daily.map((day, index) => {
                const height = day.revenueMinor > 0 ? Math.max(3, day.revenueMinor / maxDaily * 100) : 0;
                const label = formatDate(day.date);
                return <div className="analytics-chart-day" key={day.date}
                  title={label + ': ' + formatMinorAmount(day.revenueMinor, analytics!.currency) + ' · ' + day.orderCount + ' paid orders'}>
                  <div className="analytics-chart-track"><span className={day.revenueMinor > 0 ? 'analytics-chart-bar has-value' : 'analytics-chart-bar'}
                    style={{ height: height + '%' }} /></div>
                  <small>{index % 7 === 0 || index === 29 ? label.split(' ')[0] : ''}</small>
                </div>;
              })}
            </div>
            <div className="analytics-chart-footer"><span>{daily[0] ? formatDate(daily[0].date) : 'No reporting period'}</span>
              <span>{daily[29] ? formatDate(daily[29].date) : 'No reporting period'}</span></div>
            <div className="dashboard-sales-summary">
              <div><span>Paid revenue</span><strong>{formatMinorAmount(analytics!.current.revenueMinor, analytics!.currency)}</strong></div>
              <div><span>Paid orders</span><strong>{analytics!.current.paidOrders.toLocaleString('en-NG')}</strong></div>
              <div><span>Average order value</span><strong>{formatMinorAmount(analytics!.current.averageOrderMinor, analytics!.currency)}</strong></div>
            </div>
            {analytics!.current.paidOrders === 0 ? <p className="dashboard-chart-note">No verified paid sales in this period yet. Unpaid and failed orders are excluded.</p> : null}
            {itemsResult?.error ? <p className="notice-info">Product sales breakdown is unavailable; paid revenue remains available.</p> : null}
            {salesTruncated ? <p className="notice-info">The reporting query reached its safety limit. Totals reflect the latest available records, not a complete period total.</p> : null}
            {itemsTruncated ? <p className="notice-info">The product breakdown reached its reporting limit.</p> : null}
          </>}
        </section> : null}

        {ordersAccess ? <section className="surface-card dashboard-orders-card">
          <div className="section-heading"><div><h2>Recent orders</h2><p className="muted">The latest purchases across your business.</p></div><Link href="/orders">View all ↗</Link></div>
          {recentResult?.error ? <div className="empty-state dashboard-data-state">
            <strong>Orders could not be loaded</strong><p>Refresh the page or check your workspace connection.</p>
          </div> : recentOrders.length ? <div className="dashboard-order-list">
            {recentOrders.map((order) => <div className="dashboard-order-row" key={order.id}>
              <span className="dashboard-order-icon" aria-hidden="true">▤</span>
              <span className="dashboard-order-copy"><strong>{order.order_number}</strong><small>{formatOrderDate(order.created_at)}</small></span>
              <span className="dashboard-order-state">
                <span className={'status-pill status-' + order.status}>{order.status.replaceAll('_', ' ')}</span>
                <small className={'dashboard-payment-status status-text-' + order.payment_status}>{order.payment_status.replaceAll('_', ' ')}</small>
              </span>
              <strong className="dashboard-order-total">{formatMinorAmount(order.total_minor, order.currency)}</strong>
            </div>)}
          </div> : <div className="empty-state dashboard-data-state">
            <span className="empty-icon" aria-hidden="true">↗</span><strong>Your first order will appear here</strong>
            <p>Customer purchases will show their order and payment status here.</p><Link href="/stores">Set up your storefront</Link>
          </div>}
        </section> : null}
      </div>

      <div className="dashboard-secondary-grid">
        <section className="surface-card dashboard-actions-card">
          <div className="section-heading"><div><h2>Quick actions</h2><p className="muted">Common tasks, one step away.</p></div></div>
          {quickActions.length ? <div className="dashboard-action-list">
            {quickActions.map((action) => <Link className="dashboard-action" href={action.href} key={action.href}>
              <span className="dashboard-action-icon" aria-hidden="true">{action.icon}</span>
              <span><strong>{action.title}</strong><small>{action.description}</small></span><span className="dashboard-action-arrow" aria-hidden="true">↗</span>
            </Link>)}
          </div> : <div className="empty-state dashboard-data-state"><strong>Your workspace is ready</strong>
            <p>Available actions appear here based on your role.</p></div>}
        </section>

        {storesAccess ? <section className="surface-card dashboard-stores-card">
          <div className="section-heading"><div><h2>Storefront status</h2><p className="muted">Publication status from your workspace.</p></div><Link href="/stores">Manage ↗</Link></div>
          {storesResult?.error ? <div className="empty-state dashboard-data-state">
            <strong>Store status is unavailable</strong><p>Commerce could not read your storefront records.</p>
          </div> : stores.length ? <>
            <div className="dashboard-store-summary">
              <div><strong>{activeStores.length}</strong><span>Live</span></div>
              <div><strong>{stores.length - activeStores.length}</strong><span>Draft or paused</span></div>
            </div>
            <div className="dashboard-store-list">{stores.slice(0, 4).map((store) => <div className="dashboard-store-row" key={store.id}>
              <span className="dashboard-store-icon" aria-hidden="true">⌂</span>
              <span><strong>{store.name}</strong><small>/{store.slug}</small></span>
              <span className={'status-pill status-' + store.status}>{store.status.replaceAll('_', ' ')}</span>
              {store.status === 'active'
                ? <Link href={'/s/' + workspace.slug + '/' + store.slug} target="_blank" rel="noreferrer">Open ↗</Link>
                : <Link href={'/store-builder?store=' + encodeURIComponent(store.slug)}>Continue setup</Link>}
            </div>)}</div>
            {stores.length > 4 ? <p className="fine-print">Showing 4 of {storesResult?.count ?? stores.length} storefronts.</p> : null}
            {storesTruncated ? <p className="notice-info">Store summary is based on the latest 100 storefronts.</p> : null}
          </> : <div className="empty-state dashboard-data-state"><span className="empty-icon" aria-hidden="true">⌂</span>
            <strong>No storefronts yet</strong><p>Create a store and prepare its catalogue before publishing.</p><Link href="/stores">Create a store</Link>
          </div>}
        </section> : null}

        {reports ? <section className="surface-card dashboard-products-card">
          <div className="section-heading"><div><h2>Top products</h2><p className="muted">Ranked by verified paid line-item sales.</p></div><Link href="/products">View catalogue ↗</Link></div>
          {itemsResult?.error ? <div className="empty-state dashboard-data-state">
            <strong>Product sales are unavailable</strong><p>Commerce could not load recent order items.</p>
          </div> : analytics?.topProducts.length ? <div className="dashboard-top-products">
            {analytics.topProducts.slice(0, 4).map((product, index) => <div className="dashboard-top-product" key={product.title}>
              <span className="dashboard-product-rank">{index + 1}</span>
              <span className="dashboard-product-copy"><strong>{product.title}</strong><small>{product.units.toLocaleString('en-NG')} sold</small></span>
              <strong className="dashboard-product-revenue">{formatMinorAmount(product.revenueMinor, analytics.currency)}</strong>
            </div>)}
          </div> : <div className="empty-state dashboard-data-state">
            <strong>No product sales to rank</strong><p>Products appear here after paid orders include line items.</p>
          </div>}
        </section> : null}

        {inventoryAccess ? <section className="surface-card dashboard-inventory-card">
          <div className="section-heading"><div><h2>Inventory signals</h2><p className="muted">Stock available across tracked locations.</p></div><Link href="/inventory">View inventory ↗</Link></div>
          {inventoryResult?.error ? <div className="empty-state dashboard-data-state">
            <strong>Inventory status is unavailable</strong><p>Commerce could not load the latest stock balances.</p>
          </div> : <>
            <div className="dashboard-inventory-value"><strong>{lowStockVariants.size.toLocaleString('en-NG')}</strong><span>Low-stock variants</span></div>
            <p className="dashboard-chart-note">Available stock of 3 units or fewer at a tracked location.</p>
            {inventoryTruncated ? <p className="notice-info">Summary is based on the latest 1,000 stock records.</p> : null}
            {lowStockVariants.size > 0 ? <Link className="dashboard-inline-action" href="/inventory">Review stock levels ↗</Link>
              : <span className="dashboard-healthy-note">No low-stock variants in the loaded records.</span>}
          </>}
        </section> : null}
      </div>

      <details className="dashboard-identifiers">
        <summary>Workspace identifiers</summary>
        <div className="quick-links">
          <div className="quick-link-static"><span>◉</span><div><strong>Account ID</strong><small>{accountId ?? 'Account ID is being assigned'}</small></div></div>
          <div className="quick-link-static"><span>⌂</span><div><strong>Business ID</strong><small>{businessId ?? 'Business ID is being assigned'}</small></div></div>
        </div>
      </details>
    </>
  );
}
