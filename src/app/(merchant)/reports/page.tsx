import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { canReadReports } from '@/lib/merchant-permissions';

type Props = { searchParams: Promise<{ start?: string; end?: string }> };
type ReportData = {
  currency?: string;
  start_date?: string;
  end_date?: string;
  sales?: {
    paid_revenue_minor?: number;
    paid_orders?: number;
    cancelled_orders?: number;
    daily?: Array<{ day: string; paid_orders: number; paid_revenue_minor: number }>;
    channels?: Array<{ channel: string; orders: number; revenue_minor: number }>;
  };
  inventory?: {
    variants?: number;
    on_hand_units?: number;
    reserved_units?: number;
    available_units?: number;
    valuation_minor?: number;
  };
  purchasing?: {
    orders?: number;
    ordered_value_minor?: number;
    received_value_minor?: number;
    open_orders?: number;
    received_orders?: number;
  };
  financials?: {
    revenue_minor?: number;
    expense_minor?: number;
    gross_profit_minor?: number;
    posted_entries?: number;
  } | null;
  financials_restricted?: boolean;
};

function validDate(value?: string) {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)));
}
function money(minor: number | undefined, currency: string) {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 2 }).format((minor ?? 0) / 100);
}

export default async function ReportsPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canReadReports(role)) redirect('/dashboard');
  const end = validDate(params.end) ? params.end! : new Date().toISOString().slice(0,10);
  const startDate = new Date(end + 'T00:00:00.000Z');
  startDate.setUTCDate(startDate.getUTCDate() - 29);
  const start = validDate(params.start) ? params.start! : startDate.toISOString().slice(0,10);
  if (Date.parse(end) < Date.parse(start) || (Date.parse(end) - Date.parse(start)) / 86400000 > 366) {
    redirect('/reports');
  }

  const { data, error } = await supabase.rpc('get_commerce_business_reports', {
    p_workspace_id: workspace.id, p_start_date: start, p_end_date: end
  });
  const report = (data ?? {}) as ReportData;
  const currency = report.currency || workspace.default_currency;

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">AUDITED BUSINESS INTELLIGENCE</p>
          <h1>Business reports</h1>
          <p className="muted">Workspace-scoped sales, stock, purchasing and profitability aggregates for {workspace.name}.</p>
        </div>
      </div>
      {error ? <p className="notice-error">Reports could not be generated for this date range.</p> : null}
      <section className="surface-card">
        <form className="content-columns" action="/reports" method="get">
          <label>Start date<input type="date" name="start" defaultValue={start} required /></label>
          <label>End date<input type="date" name="end" defaultValue={end} required /></label>
          <button className="primary-button" type="submit">Run reports</button>
        </form>
        <p className="fine-print">Period: {start} to {end}. Report values are derived from persisted order, inventory, purchasing and journal records; no customer contact details are included.</p>
      </section>

      <div className="content-columns">
        <section className="surface-card">
          <div className="section-heading"><div><h2>Sales performance</h2><p className="muted">Paid orders only for recognised revenue.</p></div></div>
          <div className="metric-grid">
            <div><small>Paid revenue</small><strong>{money(report.sales?.paid_revenue_minor,currency)}</strong></div>
            <div><small>Paid orders</small><strong>{report.sales?.paid_orders ?? 0}</strong></div>
            <div><small>Cancelled orders</small><strong>{report.sales?.cancelled_orders ?? 0}</strong></div>
          </div>
          <h3>Sales by channel</h3>
          {report.sales?.channels?.length ? (
            <div className="table-wrap"><table><thead><tr><th>Channel</th><th>Orders</th><th>Revenue</th></tr></thead>
              <tbody>{report.sales.channels.map((item) => <tr key={item.channel}><td>{item.channel}</td><td>{item.orders}</td><td>{money(item.revenue_minor,currency)}</td></tr>)}</tbody>
            </table></div>
          ) : <p className="muted">No paid channel activity in this period.</p>}
        </section>

        <section className="surface-card">
          <div className="section-heading"><div><h2>Inventory position</h2><p className="muted">Current workspace stock position and cost valuation.</p></div></div>
          <div className="metric-grid">
            <div><small>Variants tracked</small><strong>{report.inventory?.variants ?? 0}</strong></div>
            <div><small>On hand</small><strong>{report.inventory?.on_hand_units ?? 0}</strong></div>
            <div><small>Reserved</small><strong>{report.inventory?.reserved_units ?? 0}</strong></div>
            <div><small>Available</small><strong>{report.inventory?.available_units ?? 0}</strong></div>
          </div>
          <p><strong>Inventory valuation:</strong> {money(report.inventory?.valuation_minor,currency)}</p>
        </section>
      </div>

      <div className="content-columns">
        <section className="surface-card">
          <div className="section-heading"><div><h2>Purchasing performance</h2><p className="muted">Commitments, received goods and open purchase orders.</p></div></div>
          <div className="metric-grid">
            <div><small>Purchase orders</small><strong>{report.purchasing?.orders ?? 0}</strong></div>
            <div><small>Open commitments</small><strong>{report.purchasing?.open_orders ?? 0}</strong></div>
            <div><small>Received orders</small><strong>{report.purchasing?.received_orders ?? 0}</strong></div>
          </div>
          <p>Ordered value: <strong>{money(report.purchasing?.ordered_value_minor,currency)}</strong></p>
          <p>Goods received: <strong>{money(report.purchasing?.received_value_minor,currency)}</strong></p>
        </section>
        <section className="surface-card">
          <div className="section-heading"><div><h2>Profitability & financials</h2><p className="muted">Posted journals only; this section is permission-restricted.</p></div></div>
          {report.financials_restricted || !report.financials ? (
            <p className="notice-info">Your role has aggregate operational reporting access, but financial statement totals require finance.read.</p>
          ) : (
            <div className="metric-grid">
              <div><small>Revenue</small><strong>{money(report.financials.revenue_minor,currency)}</strong></div>
              <div><small>Expenses</small><strong>{money(report.financials.expense_minor,currency)}</strong></div>
              <div><small>Gross profit</small><strong>{money(report.financials.gross_profit_minor,currency)}</strong></div>
              <div><small>Posted entries</small><strong>{report.financials.posted_entries ?? 0}</strong></div>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
