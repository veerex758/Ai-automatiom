import { randomUUID } from 'node:crypto';
import { getMerchantContext } from '@/lib/merchant';
import { isPlatformOperator } from '@/lib/platform-operations-access';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { recordPlatformExpenseAction } from '@/app/actions/platform-finance';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<Record<string,string | string[] | undefined>>;
type AccountRow = { account_code: string; account_name: string; account_type: string; balance_minor?: number; debit_minor?: number; credit_minor?: number; net_debit_minor?: number; net_amount_minor?: number };
type Statement = {
  currency: string;
  period_balanced: boolean;
  balance_sheet_balanced: boolean;
  period_debits_minor: number;
  period_credits_minor: number;
  trial_balance: AccountRow[];
  profit_loss: AccountRow[];
  balance_sheet: AccountRow[];
};
type Summary = {
  currency: string;
  recognized_platform_revenue_minor: number;
  recorded_platform_expenses_minor: number;
  gross_profit_minor: number;
  operating_profit_minor: number;
  operating_margin_basis_points: number | null;
  processor_clearing_ledger_balance_minor: number;
  subscriptions: { active_paying_merchants: number; free_merchants: number; trial_merchants: number; past_due_merchants: number; mrr_minor: number; arr_minor: number };
  marketplace: { month_to_date_eligible_gmv_minor: number; month_to_date_commission_assessed_minor: number; commission_rate_basis_points: number };
};

function money(value: number | null | undefined, currency = 'NGN') {
  const amount = Number(value ?? 0);
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount / 100);
}

function today() {
  return new Date().toISOString().slice(0,10);
}

export default async function PlatformFinancialsPage({ searchParams }: { searchParams: SearchParams }) {
  const { user, role } = await getMerchantContext();
  if (!isPlatformOperator(user.id) || !['owner','admin'].includes(role)) {
    return <section className="surface-card"><h1>Platform financials</h1><p className="muted">This area is restricted to explicitly allowlisted platform finance operators.</p></section>;
  }

  const params = await searchParams;
  const expenseIdempotencyKey = 'platform-expense:' + randomUUID().replaceAll('-', '');
  const start = typeof params.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.start) ? params.start : today().slice(0,8)+'01';
  const end = typeof params.end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.end) ? params.end : today();
  let setupError = '';
  let summary: Summary | null = null;
  let statements: Statement | null = null;
  try {
    const admin = createCommerceAdminClient();
    const [summaryResult, statementResult] = await Promise.all([
      admin.rpc('get_commerce_platform_financial_summary'),
      admin.rpc('get_commerce_platform_financial_statements', {
        p_start_date: start,
        p_end_date: end,
        p_currency: 'NGN'
      })
    ]);
    if (summaryResult.error || statementResult.error) throw new Error('Platform financial RPC is not available.');
    summary = summaryResult.data as Summary;
    statements = statementResult.data as Statement;
  } catch {
    setupError = 'Platform financial schema or service credentials are unavailable. No balances are inferred from payment totals.';
  }

  return (
    <>
      <div className="page-heading"><div><p className="eyebrow">PLATFORM FINANCE</p><h1>Company financials</h1><p className="muted">Commerce revenue, expenses, marketplace commission and company books. Merchant proceeds are not Commerce revenue.</p></div></div>
      {setupError ? <p className="notice-error">{setupError}</p> : null}
      {params.expense ? <p className="notice-success">Platform expense and balanced journal entry recorded.</p> : null}
      {params.error === 'permission' ? <p className="notice-error">You are not authorized to record platform expenses.</p> : null}
      {params.error === 'invalid' ? <p className="notice-error">Check the expense date, category, currency and amount in minor units.</p> : null}
      {params.error === 'save' || params.error === 'service_unavailable' ? <p className="notice-error">The platform expense could not be recorded. The ledger has not been reported as updated.</p> : null}

      {summary ? (
        <>
          <section className="metric-grid">
            <div className="surface-card"><small>Recognized platform revenue</small><strong>{money(summary.recognized_platform_revenue_minor)}</strong></div>
            <div className="surface-card"><small>Recorded platform expenses</small><strong>{money(summary.recorded_platform_expenses_minor)}</strong></div>
            <div className="surface-card"><small>Gross profit</small><strong>{money(summary.gross_profit_minor)}</strong></div>
            <div className="surface-card"><small>Operating profit</small><strong>{money(summary.operating_profit_minor)}</strong></div>
            <div className="surface-card"><small>Monthly recurring revenue</small><strong>{money(summary.subscriptions.mrr_minor)}</strong></div>
            <div className="surface-card"><small>Annual recurring revenue</small><strong>{money(summary.subscriptions.arr_minor)}</strong></div>
            <div className="surface-card"><small>Marketplace GMV this month</small><strong>{money(summary.marketplace.month_to_date_eligible_gmv_minor)}</strong></div>
            <div className="surface-card"><small>2% commission assessed</small><strong>{money(summary.marketplace.month_to_date_commission_assessed_minor)}</strong></div>
          </section>
          <section className="surface-card">
            <div className="section-heading"><div><h2>Subscription and marketplace activity</h2><p className="muted">Amounts are in NGN. These are ledger/reporting figures, not forecasts.</p></div></div>
            <div className="metric-grid">
              <div><small>Paying merchants</small><strong>{summary.subscriptions.active_paying_merchants}</strong></div>
              <div><small>Free merchants</small><strong>{summary.subscriptions.free_merchants}</strong></div>
              <div><small>Trialing merchants</small><strong>{summary.subscriptions.trial_merchants}</strong></div>
              <div><small>Past-due merchants</small><strong>{summary.subscriptions.past_due_merchants}</strong></div>
              <div><small>Processor clearing balance</small><strong>{money(summary.processor_clearing_ledger_balance_minor)}</strong></div>
              <div><small>Operating margin</small><strong>{summary.operating_margin_basis_points === null ? '—' : (summary.operating_margin_basis_points / 100).toFixed(2) + '%'}</strong></div>
            </div>
          </section>
        </>
      ) : null}

      <section className="surface-card">
        <div className="section-heading"><div><h2>Platform financial statements</h2><p className="muted">Trial balance and P&amp;L for the selected period; balance sheet cumulative through its end date.</p></div></div>
        <form action="/operations/financials" method="get" className="content-columns">
          <label>Period start<input name="start" type="date" defaultValue={start} required /></label>
          <label>Period end<input name="end" type="date" defaultValue={end} required /></label>
          <button className="primary-button" type="submit">Update statements</button>
        </form>
        {statements ? <>
          <div className="metric-grid">
            <div><small>Period debits</small><strong>{money(statements.period_debits_minor)}</strong></div>
            <div><small>Period credits</small><strong>{money(statements.period_credits_minor)}</strong></div>
            <div><small>Trial balance</small><strong>{statements.period_balanced ? 'Balanced' : 'Needs review'}</strong></div>
            <div><small>Balance sheet</small><strong>{statements.balance_sheet_balanced ? 'Balanced' : 'Needs review'}</strong></div>
          </div>
          <h3>Trial balance</h3>
          <div className="table-wrap"><table><thead><tr><th>Account</th><th>Type</th><th>Debits</th><th>Credits</th><th>Net debit</th></tr></thead>
            <tbody>{statements.trial_balance.map((row) => <tr key={row.account_code}><td>{row.account_code} · {row.account_name}</td><td>{row.account_type}</td><td>{money(row.debit_minor)}</td><td>{money(row.credit_minor)}</td><td>{money(row.net_debit_minor)}</td></tr>)}</tbody>
          </table></div>
          <div className="content-columns">
            <div><h3>Profit &amp; loss</h3><div className="table-wrap"><table><thead><tr><th>Account</th><th>Type</th><th>Net amount</th></tr></thead>
              <tbody>{statements.profit_loss.map((row) => <tr key={row.account_code}><td>{row.account_code} · {row.account_name}</td><td>{row.account_type}</td><td>{money(row.net_amount_minor)}</td></tr>)}</tbody>
            </table></div></div>
            <div><h3>Balance sheet</h3><div className="table-wrap"><table><thead><tr><th>Account</th><th>Type</th><th>Balance</th></tr></thead>
              <tbody>{statements.balance_sheet.map((row) => <tr key={row.account_code}><td>{row.account_code} · {row.account_name}</td><td>{row.account_type}</td><td>{money(row.balance_minor)}</td></tr>)}</tbody>
            </table></div></div>
          </div>
        </> : <p className="muted">Financial statements will appear after the platform ledger migration has passed Database CI.</p>}
      </section>

      <section className="surface-card">
        <div className="section-heading"><div><h2>Record a platform expense</h2><p className="muted">Only allowlisted platform operators can record an expense. A balanced journal posting is created atomically.</p></div></div>
        <form action={recordPlatformExpenseAction} className="content-columns">
          <input type="hidden" name="idempotency_key" value={expenseIdempotencyKey} />
          <label>Date<input type="date" name="expense_date" defaultValue={today()} /></label>
          <label>Category<select name="category" required>
            <option value="infrastructure">Infrastructure</option><option value="provider_fees">Provider fees</option>
            <option value="ai_inference">AI inference</option><option value="logistics">Logistics</option>
            <option value="marketing">Marketing</option><option value="engineering">Engineering</option>
            <option value="customer_support">Customer support</option><option value="security_compliance">Security &amp; compliance</option>
            <option value="administration">Administration</option>
          </select></label>
          <label>Vendor<input name="vendor" maxLength={160} /></label>
          <label>Amount (minor units)<input name="amount_minor" type="number" min="1" step="1" required /></label>
          <label>Currency<input name="currency" defaultValue="NGN" pattern="[A-Z]{3}" required /></label>
          <label>External reference<input name="external_reference" maxLength={180} /></label>
          <label className="wide-field">Description<input name="description" minLength={2} maxLength={240} required /></label>
          <button className="primary-button" type="submit">Record expense and post journal</button>
        </form>
      </section>
      <p className="fine-print">Merchant settlement statements do not perform a bank transfer. No payout is shown as paid unless a provider transfer is implemented, independently verified and journaled. CAC, cash runway and LTV/CAC remain unavailable until source data is recorded.</p>
    </>
  );
}
