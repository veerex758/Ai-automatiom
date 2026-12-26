import { redirect } from 'next/navigation';
import { resolveBusinessRecommendationAction } from '@/app/actions/business-intelligence';
import { getMerchantContext } from '@/lib/merchant';
import { canReadReports } from '@/lib/merchant-permissions';
import { formatMinorAmount } from '@/lib/money';
import BusinessAssistant from './business-assistant';

type Forecast = {
  product: string;
  sku: string | null;
  forecast_units_30d: number;
  available_units: number;
  incoming_units: number;
  shortage_units: number;
  days_of_cover: number | null;
  confidence: 'low' | 'medium' | 'high';
  computed_at: string;
};
type Recommendation = {
  id: string;
  category: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  details: string;
  suggested_action: string;
  evidence: Record<string, unknown>;
  created_at: string;
};
type Intelligence = {
  currency?: string;
  generated_at?: string;
  sales?: {
    paid_revenue_minor?: number;
    previous_paid_revenue_minor?: number;
    paid_orders?: number;
    cancelled_orders?: number;
    revenue_change_percent?: number | null;
    daily?: Array<{ day: string; paid_orders: number; paid_revenue_minor: number }>;
    channels?: Array<{ channel: string; paid_orders: number; revenue_minor: number }>;
    top_products?: Array<{ product: string; units: number; revenue_minor: number }>;
  };
  customers?: {
    paying_customers_90d?: number;
    repeat_customers_90d?: number;
    repeat_rate_percent?: number;
  };
  forecasts?: Forecast[];
  recommendations?: Recommendation[];
  payment_reminders_due?: number;
  financials?: {
    revenue_minor?: number;
    expenses_minor?: number;
    cogs_minor?: number;
    gross_profit_minor?: number;
    posted_entries?: number;
  } | null;
  financials_restricted?: boolean;
};

type Props = { searchParams: Promise<{ resolved?: string; error?: string }> };

function metric(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
function dateTime(value?: string) {
  if (!value) return 'Not available';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('en-NG') : 'Not available';
}
function changeLabel(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'No previous-period baseline';
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}% versus the previous 30 days`;
}

export const dynamic = 'force-dynamic';

export default async function BusinessIntelligencePage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canReadReports(role)) redirect('/dashboard');

  const { data, error } = await supabase.rpc('get_commerce_business_intelligence', {
    p_workspace_id: workspace.id
  });
  const intelligence = (data ?? {}) as Intelligence;
  const currency = intelligence.currency || workspace.default_currency;
  const sales = intelligence.sales ?? {};
  const customers = intelligence.customers ?? {};
  const forecasts = Array.isArray(intelligence.forecasts) ? intelligence.forecasts : [];
  const recommendations = Array.isArray(intelligence.recommendations) ? intelligence.recommendations : [];
  const daily = Array.isArray(sales.daily) ? sales.daily : [];
  const maxDaily = Math.max(1, ...daily.map(day => metric(day.paid_revenue_minor)));
  const pendingReminders = metric(intelligence.payment_reminders_due);

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">BUSINESS INTELLIGENCE & AUTOMATION</p>
          <h1>Understand what is happening in your business</h1>
          <p className="muted">Sales, customer behaviour, inventory demand and evidence-backed recommendations for {workspace.name}.</p>
        </div>
      </div>
      {params.resolved ? <p className="notice-success">Recommendation decision saved and recorded in the audit log.</p> : null}
      {params.error ? <p className="notice-error">The recommendation could not be updated. Refresh and check its current status.</p> : null}
      {error ? (
        <section className="surface-card">
          <p className="notice-error">Business intelligence is unavailable. Confirm the intelligence migration has passed Database CI and that your role has reports.read.</p>
        </section>
      ) : (
        <>
          <div className="analytics-period-note"><span className="status-dot" /> Last 30 complete days · Updated {dateTime(intelligence.generated_at)}</div>
          <section className="metric-grid analytics-metrics" aria-label="Business intelligence overview">
            <article className="metric-card">
              <span>Paid revenue</span>
              <strong>{formatMinorAmount(metric(sales.paid_revenue_minor), currency)}</strong>
              <small>{changeLabel(sales.revenue_change_percent)}</small>
            </article>
            <article className="metric-card">
              <span>Paid orders</span>
              <strong>{metric(sales.paid_orders).toLocaleString('en-NG')}</strong>
              <small>{metric(sales.cancelled_orders).toLocaleString('en-NG')} cancelled in this period</small>
            </article>
            <article className="metric-card">
              <span>Repeat purchase rate</span>
              <strong>{metric(customers.repeat_rate_percent).toFixed(1)}%</strong>
              <small>{metric(customers.repeat_customers_90d)} repeat customers from {metric(customers.paying_customers_90d)} paying customers · 90 days</small>
            </article>
            <article className="metric-card">
              <span>Projected stock shortages</span>
              <strong>{forecasts.filter(item => metric(item.shortage_units) > 0).length}</strong>
              <small>Variants with projected demand above available and incoming stock</small>
            </article>
          </section>

          <div className="analytics-content-grid">
            <section className="surface-card analytics-panel">
              <div className="section-heading">
                <div><h2>Sales trends</h2><p className="muted">Verified paid revenue by day; the current incomplete day is excluded.</p></div>
              </div>
              {daily.length ? (
                <div className="analytics-chart" role="img" aria-label="Daily paid revenue for the last 30 complete days">
                  {daily.map((day, index) => {
                    const revenue = metric(day.paid_revenue_minor);
                    const height = revenue > 0 ? Math.max(3, (revenue / maxDaily) * 100) : 0;
                    return (
                      <div className="analytics-chart-day" key={day.day} title={`${day.day}: ${formatMinorAmount(revenue, currency)} · ${metric(day.paid_orders)} orders`}>
                        <div className="analytics-chart-track"><span className={revenue > 0 ? 'analytics-chart-bar has-value' : 'analytics-chart-bar'} style={{ height: `${height}%` }} /></div>
                        <small>{index % 5 === 0 || index === daily.length - 1 ? day.day.slice(8, 10) : ''}</small>
                      </div>
                    );
                  })}
                </div>
              ) : <div className="empty-state"><strong>No paid sales history yet</strong><p>Sales trends appear after payment-confirmed orders are recorded.</p></div>}
            </section>
            <section className="surface-card analytics-panel">
              <div className="section-heading"><div><h2>Top-selling products</h2><p className="muted">Ranked by paid line-item revenue.</p></div></div>
              {sales.top_products?.length ? (
                <div className="table-wrap"><table><thead><tr><th>Product</th><th>Units</th><th>Revenue</th></tr></thead>
                  <tbody>{sales.top_products.map(item => <tr key={item.product}><td>{item.product}</td><td>{metric(item.units).toLocaleString('en-NG')}</td><td>{formatMinorAmount(metric(item.revenue_minor), currency)}</td></tr>)}</tbody>
                </table></div>
              ) : <div className="empty-state"><strong>No products to rank</strong><p>Paid order line items will appear here.</p></div>}
            </section>
          </div>

          <div className="analytics-content-grid">
            <section className="surface-card analytics-panel">
              <div className="section-heading"><div><h2>Demand forecast</h2><p className="muted">Estimated unit demand over the next 30 days from the last 56 days of paid sales, adjusted for recent trend and incoming purchase orders.</p></div></div>
              {forecasts.length ? (
                <div className="table-wrap"><table>
                  <thead><tr><th>Product / SKU</th><th>Forecast units</th><th>Available</th><th>Incoming</th><th>Shortage</th><th>Confidence</th></tr></thead>
                  <tbody>{forecasts.map(item => <tr key={item.sku || item.product}>
                    <td><strong>{item.product}</strong><small>{item.sku || 'No SKU'}</small></td>
                    <td>{metric(item.forecast_units_30d).toLocaleString('en-NG')}</td>
                    <td>{metric(item.available_units).toLocaleString('en-NG')}</td>
                    <td>{metric(item.incoming_units).toLocaleString('en-NG')}</td>
                    <td>{metric(item.shortage_units).toLocaleString('en-NG')}</td>
                    <td>{item.confidence}</td>
                  </tr>)}</tbody>
                </table></div>
              ) : <div className="empty-state"><strong>No demand forecasts yet</strong><p>The scheduled Business Intelligence scan creates forecasts from available paid-order history. Sparse history is labelled low confidence.</p></div>}
              <p className="fine-print">Forecasts are operational estimates, not guarantees. The current baseline weights recent 28-day sales at 70%, the preceding 28 days at 30%, and caps the trend adjustment between 0.75× and 1.25×.</p>
            </section>
            <section className="surface-card analytics-panel">
              <div className="section-heading"><div><h2>Sales channels</h2><p className="muted">Paid revenue and orders by channel.</p></div></div>
              {sales.channels?.length ? (
                <div className="analytics-ranked-list">{sales.channels.map(item => <div className="analytics-ranked-item" key={item.channel}>
                  <div className="analytics-ranked-heading"><strong>{item.channel}</strong><span>{formatMinorAmount(metric(item.revenue_minor), currency)}</span></div>
                  <small>{metric(item.paid_orders)} paid orders</small>
                </div>)}</div>
              ) : <div className="empty-state"><strong>No channel activity</strong><p>Channel performance appears after verified paid sales.</p></div>}
              <div className="analytics-signal-list">
                <div><span>Payment reminders to review</span><strong>{pendingReminders.toLocaleString('en-NG')}</strong><small>Unpaid orders at least 24 hours old. These are merchant reminders, not automatically sent customer messages.</small></div>
              </div>
            </section>
          </div>

          <section className="surface-card">
            <div className="section-heading"><div><h2>Profit analysis</h2><p className="muted">Posted accounting journals only. Access is separately restricted by finance.read.</p></div></div>
            {intelligence.financials_restricted || !intelligence.financials ? (
              <p className="notice-info">Your role can see aggregate operational performance, but profitability totals require finance.read.</p>
            ) : (
              <div className="metric-grid">
                <div className="metric-card"><span>Posted revenue</span><strong>{formatMinorAmount(metric(intelligence.financials.revenue_minor), currency)}</strong></div>
                <div className="metric-card"><span>Expenses</span><strong>{formatMinorAmount(metric(intelligence.financials.expenses_minor), currency)}</strong></div>
                <div className="metric-card"><span>Cost of goods sold</span><strong>{formatMinorAmount(metric(intelligence.financials.cogs_minor), currency)}</strong></div>
                <div className="metric-card"><span>Gross profit</span><strong>{formatMinorAmount(metric(intelligence.financials.gross_profit_minor), currency)}</strong></div>
              </div>
            )}
          </section>

          <section className="surface-card">
            <div className="section-heading"><div><h2>Business recommendations</h2><p className="muted">Recommendations include the evidence and suggested next action. Accepting a recommendation records a decision; it does not execute a stock, price, purchase or payment change.</p></div></div>
            {recommendations.length ? (
              <div className="invitation-list">
                {recommendations.map(item => <article className="invitation-row" key={item.id}>
                  <div className="invitation-details">
                    <strong>{item.title}</strong>
                    <small>{item.category} · {item.severity} · {dateTime(item.created_at)}</small>
                    <p>{item.details}</p>
                    <small><strong>Suggested next step:</strong> {item.suggested_action}</small>
                  </div>
                  <div className="agent-decision-actions">
                    <form action={resolveBusinessRecommendationAction}>
                      <input type="hidden" name="recommendation_id" value={item.id} />
                      <input type="hidden" name="decision" value="accepted" />
                      <button className="table-action" type="submit">Accept</button>
                    </form>
                    <form action={resolveBusinessRecommendationAction}>
                      <input type="hidden" name="recommendation_id" value={item.id} />
                      <input type="hidden" name="decision" value="dismissed" />
                      <button className="secondary-button" type="submit">Dismiss</button>
                    </form>
                  </div>
                </article>)}
              </div>
            ) : <div className="empty-state"><strong>No open recommendations</strong><p>Evidence-backed sales, stock, customer and payment reminders appear after the intelligence scan.</p></div>}
          </section>

          <BusinessAssistant currency={currency} />
        </>
      )}
      <p className="fine-print">Customer insights are aggregate-only. Business Assistant receives bounded workspace aggregates, not customer names, phone numbers, email addresses, addresses, order IDs or payment references.</p>
    </>
  );
}
