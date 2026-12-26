import { redirect } from 'next/navigation';
import {
  createExpenseAction,
  approveExpenseAction,
  createJournalEntryAction,
  reverseJournalEntryAction,
  createBankAccountAction,
  createBankReconciliationAction,
  addBankStatementLineAction,
  matchBankStatementLineAction,
  completeBankReconciliationAction
} from '@/app/actions/business-operations';
import { getMerchantContext } from '@/lib/merchant';
import { canAccessFinance } from '@/lib/merchant-permissions';

type Props = { searchParams: Promise<{ error?: string; expense?: string; approved?: string; journal?: string; reversed?: string; bank?: string; reconciliation?: string; statement?: string; matched?: string; reconciled?: string; start?: string; end?: string }> };
type Account = { id: string; code: string; name: string; account_type: string; normal_balance: string };
type Expense = { id: string; expense_date: string; vendor: string | null; description: string; amount_minor: number; currency: string; status: string; submitted_by: string; category_account_id: string; payment_account_id: string; journal_entry_id: string | null };
type BankAccount = { id: string; name: string; bank_name: string | null; account_last4: string | null; ledger_account_id: string; currency: string };
type Reconciliation = { id: string; bank_account_id: string; period_start: string; period_end: string; statement_opening_minor: number; statement_closing_minor: number; status: string };
type StatementLine = { id: string; reconciliation_id: string; transaction_date: string; description: string; amount_minor: number; transaction_reference: string | null; matched_journal_line_id: string | null };
type JournalEntry = { id: string; entry_number: number; entry_date: string; description: string; reference: string | null; source_type: string; status: string; currency: string };
type JournalLine = { id: string; journal_entry_id: string; account_id: string; debit_minor: number; credit_minor: number; description: string | null };
type BalanceRow = { account_id: string; code: string; name: string; account_type: string; debit_total_minor: number; credit_total_minor: number; net_debit_minor: number };
type ProfitRow = { code: string; name: string; account_type: string; net_amount_minor: number };
type SheetRow = { code: string; name: string; account_type: string; balance_minor: number };
type FinancialStatements = {
  trial_balance?: BalanceRow[];
  profit_loss?: ProfitRow[];
  balance_sheet?: SheetRow[];
  period_debits_minor?: number;
  period_credits_minor?: number;
  period_balanced?: boolean;
  start_date?: string;
  end_date?: string;
  currency?: string;
};

function validDate(value?: string) {
  return Boolean(value && /^\\d{4}-\\d{2}-\\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)));
}

function money(minor: number, currency: string) {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 2 }).format(minor / 100);
}

export default async function FinancePage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canAccessFinance(role)) redirect('/dashboard');
  const end = validDate(params.end) ? params.end! : new Date().toISOString().slice(0, 10);
  const defaultStartDate = new Date(end + 'T00:00:00.000Z');
  defaultStartDate.setUTCDate(defaultStartDate.getUTCDate() - 29);
  const start = validDate(params.start) ? params.start! : defaultStartDate.toISOString().slice(0, 10);
  if (Date.parse(end) < Date.parse(start) || (Date.parse(end) - Date.parse(start)) / 86400000 > 366) {
    redirect('/finance');
  }

  const [
    accountsResult, expensesResult, bankAccountsResult, reconciliationsResult,
    statementLinesResult, journalEntriesResult, statementResult
  ] = await Promise.all([
    supabase.from('commerce_chart_of_accounts')
      .select('id,code,name,account_type,normal_balance')
      .eq('workspace_id', workspace.id).eq('is_active', true).order('code'),
    supabase.from('commerce_expenses')
      .select('id,expense_date,vendor,description,amount_minor,currency,status,submitted_by,category_account_id,payment_account_id,journal_entry_id')
      .eq('workspace_id', workspace.id).order('expense_date', { ascending: false }).limit(50),
    supabase.from('commerce_bank_accounts')
      .select('id,name,bank_name,account_last4,ledger_account_id,currency')
      .eq('workspace_id', workspace.id).eq('is_active', true).order('name'),
    supabase.from('commerce_bank_reconciliations')
      .select('id,bank_account_id,period_start,period_end,statement_opening_minor,statement_closing_minor,status')
      .eq('workspace_id', workspace.id).order('created_at', { ascending: false }).limit(20),
    supabase.from('commerce_bank_statement_lines')
      .select('id,reconciliation_id,transaction_date,description,amount_minor,transaction_reference,matched_journal_line_id')
      .eq('workspace_id', workspace.id).order('transaction_date', { ascending: false }).limit(100),
    supabase.from('commerce_journal_entries')
      .select('id,entry_number,entry_date,description,reference,source_type,status,currency')
      .eq('workspace_id', workspace.id).order('entry_date', { ascending: false }).limit(50),
    supabase.rpc('get_commerce_financial_statements', {
      p_workspace_id: workspace.id, p_start_date: start, p_end_date: end
    })
  ]);

  const accounts = (accountsResult.data ?? []) as Account[];
  const expenses = (expensesResult.data ?? []) as Expense[];
  const bankAccounts = (bankAccountsResult.data ?? []) as BankAccount[];
  const reconciliations = (reconciliationsResult.data ?? []) as Reconciliation[];
  const statementLines = (statementLinesResult.data ?? []) as StatementLine[];
  const journalEntries = (journalEntriesResult.data ?? []) as JournalEntry[];
  const statements = (statementResult.data ?? {}) as FinancialStatements;
  const trialBalance = statements.trial_balance ?? [];
  const profitLoss = statements.profit_loss ?? [];
  const balanceSheet = statements.balance_sheet ?? [];

  const journalEntryIds = journalEntries.map((entry) => entry.id);
  const journalLinesResult = journalEntryIds.length
    ? await supabase.from('commerce_journal_lines')
        .select('id,journal_entry_id,account_id,debit_minor,credit_minor,description')
        .eq('workspace_id', workspace.id).in('journal_entry_id', journalEntryIds)
    : { data: [] };
  const journalLines = (journalLinesResult.data ?? []) as JournalLine[];
  const accountName = (id: string) => {
    const account = accounts.find((item) => item.id === id);
    return account ? account.code + ' · ' + account.name : 'Ledger account';
  };
  const bankName = (id: string) => bankAccounts.find((item) => item.id === id)?.name ?? 'Bank account';
  const cashAccounts = accounts.filter((account) => account.account_type === 'asset');
  const expenseAccounts = accounts.filter((account) => account.account_type === 'expense');

  const errors = [accountsResult.error, expensesResult.error, bankAccountsResult.error,
    reconciliationsResult.error, statementLinesResult.error, journalEntriesResult.error,
    statementResult.error].some(Boolean);

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">FINANCE & CONTROL</p>
          <h1>Finance & accounting</h1>
          <p className="muted">Review balances, expenses, journals and bank activity for {workspace.name}.</p>
        </div>
      </div>
      {params.expense ? <p className="notice-success">Expense submitted for independent approval.</p> : null}
      {params.approved ? <p className="notice-success">Expense approved and posted to the ledger.</p> : null}
      {params.journal ? <p className="notice-success">Balanced journal entry posted.</p> : null}
      {params.reversed ? <p className="notice-success">Reversing journal posted; original entry marked reversed.</p> : null}
      {params.bank ? <p className="notice-success">Bank account added.</p> : null}
      {params.reconciliation ? <p className="notice-success">Bank reconciliation created.</p> : null}
      {params.statement ? <p className="notice-success">Statement line added.</p> : null}
      {params.matched ? <p className="notice-success">Statement line matched.</p> : null}
      {params.reconciled ? <p className="notice-success">Bank reconciliation completed and audited.</p> : null}
      {params.error ? <p className="notice-error">The finance operation could not be completed. Check the amount, account, balance and permissions.</p> : null}
      {errors ? <p className="notice-error">Some accounting records could not be loaded.</p> : null}

      <section className="surface-card">
        <div className="section-heading"><div><h2>Financial reporting period</h2><p className="muted">Trial balance and profit & loss use this period. The balance sheet is cumulative through the selected end date.</p></div></div>
        <form className="content-columns" action="/finance" method="get">
          <label>Period start<input type="date" name="start" defaultValue={start} required /></label>
          <label>Period end<input type="date" name="end" defaultValue={end} required /></label>
          <button className="primary-button" type="submit">Update statements</button>
        </form>
        <div className="metric-grid">
          <div><small>Period debits</small><strong>{money(Number(statements.period_debits_minor ?? 0),workspace.default_currency)}</strong></div>
          <div><small>Period credits</small><strong>{money(Number(statements.period_credits_minor ?? 0),workspace.default_currency)}</strong></div>
          <div><small>Period integrity</small><strong>{statements.period_balanced ? 'Balanced' : 'Needs review'}</strong></div>
        </div>
        <p className="fine-print">Selected period: {start} to {end}. Only posted, non-reversed entries are included.</p>
      </section>
      <details className="surface-card finance-tool-disclosure">
        <summary><span><strong>Trial balance</strong><small>Period activity. Total debits must equal total credits.</small></span><b>Open section ⌄</b></summary><div className="finance-disclosure-body">
        {trialBalance.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Account</th><th>Type</th><th>Debits</th><th>Credits</th><th>Net debit</th></tr></thead>
              <tbody>{trialBalance.map((row) => (
                <tr key={row.account_id}>
                  <td><strong>{row.code} · {row.name}</strong></td><td>{row.account_type}</td>
                  <td>{money(row.debit_total_minor,workspace.default_currency)}</td>
                  <td>{money(row.credit_total_minor,workspace.default_currency)}</td>
                  <td>{money(row.net_debit_minor,workspace.default_currency)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <div className="empty-state"><strong>No ledger activity</strong><p>Posted transactions appear after purchases, sales, expenses and journals.</p></div>}
      </div></details>

      <div className="content-columns">
        <details className="surface-card finance-tool-disclosure">
          <summary><span><strong>Submit an expense</strong><small>Send an expense for independent approval.</small></span><b>Open section ⌄</b></summary><div className="finance-disclosure-body">
          <form action={createExpenseAction} className="stack-form">
            <label>Date<input name="expense_date" type="date" /></label>
            <label>Vendor<input name="vendor" maxLength={160} /></label>
            <label>Description<input name="description" required minLength={2} maxLength={240} /></label>
            <label>Expense category<select name="category_account_id" required>
              {expenseAccounts.map((account) => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}
            </select></label>
            <label>Paid from (asset account)<select name="payment_account_id" required>
              {cashAccounts.map((account) => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}
            </select></label>
            <label>Amount (minor units)<input name="amount_minor" type="number" min="1" required /></label>
            <label>Receipt reference<input name="receipt_reference" maxLength={120} /></label>
            <button className="primary-button" type="submit" disabled={!expenseAccounts.length || !cashAccounts.length}>Submit expense</button>
          </form>
        </div></details>

        <section className="surface-card">
          <div className="section-heading"><div><h2>Expense approvals</h2><p className="muted">Independent approval is required to post the expense.</p></div></div>
          {expenses.length ? (
            <div className="invitation-list">
              {expenses.map((expense) => (
                <article className="invitation-row" key={expense.id}>
                  <div className="invitation-details">
                    <strong>{expense.description} · {expense.status.replaceAll('_',' ')}</strong>
                    <small>{expense.vendor || 'No vendor'} · {expense.expense_date} · {money(expense.amount_minor,expense.currency)}</small>
                    <small>{accountName(expense.category_account_id)} / {accountName(expense.payment_account_id)}</small>
                  </div>
                  {expense.status === 'pending_approval' ? (
                    <form action={approveExpenseAction}>
                      <input type="hidden" name="expense_id" value={expense.id} />
                      <button className="table-action" type="submit">Approve & post</button>
                    </form>
                  ) : null}
                </article>
              ))}
            </div>
          ) : <div className="empty-state"><strong>No expenses submitted</strong><p>New expenses will appear here for approval and posting.</p></div>}
        </section>
      </div>

      <details className="surface-card finance-tool-disclosure">
        <summary><span><strong>Manual journal entry</strong><small>Post a balanced adjustment with a reference and audit description.</small></span><b>Open section ⌄</b></summary><div className="finance-disclosure-body">
        <form action={createJournalEntryAction} className="stack-form">
          <div className="content-columns">
            <label>Entry date<input name="entry_date" type="date" /></label>
            <label>Reference<input name="reference" maxLength={180} /></label>
          </div>
          <label>Description<input name="description" required minLength={2} maxLength={240} /></label>
          <label>Journal lines (JSON)
            <textarea name="lines" rows={6} required defaultValue={'[\n  {"account_id":"", "debit_minor":10000, "credit_minor":0, "description":"Debit line"},\n  {"account_id":"", "debit_minor":0, "credit_minor":10000, "description":"Credit line"}\n]'} />
          </label>
          <p className="fine-print">Use workspace account IDs and amounts in minor units. Every line must contain a positive debit or credit (not both); the total debits and credits must match.</p>
          <button className="primary-button" type="submit">Post balanced journal</button>
        </form>
      </div></details>

      <div className="content-columns">
        <details className="surface-card finance-tool-disclosure">
          <summary><span><strong>General ledger activity</strong><small>Review posted and reversed journal entries for this workspace.</small></span><b>Open section ⌄</b></summary><div className="finance-disclosure-body">
          {journalEntries.length ? (
            <div className="invitation-list">
              {journalEntries.map((entry) => (
                <article className="invitation-row" key={entry.id}>
                  <div className="invitation-details">
                    <strong>#{entry.entry_number} · {entry.description}</strong>
                    <small>{entry.entry_date} · {entry.source_type} · {entry.status}</small>
                    <small>{entry.reference || 'No reference'}</small>
                    {journalLines.filter((line) => line.journal_entry_id === entry.id).map((line) => (
                      <small key={line.id}>{accountName(line.account_id)} · Dr {money(line.debit_minor,entry.currency)} / Cr {money(line.credit_minor,entry.currency)}</small>
                    ))}
                  </div>
                  {entry.status === 'posted' ? (
                    <form action={reverseJournalEntryAction} className="stack-form">
                      <input type="hidden" name="journal_entry_id" value={entry.id} />
                      <label>Reversal reason<input name="reason" required minLength={3} maxLength={240} /></label>
                      <button className="table-action" type="submit">Reverse entry</button>
                    </form>
                  ) : null}
                </article>
              ))}
            </div>
          ) : <div className="empty-state"><strong>No journal entries yet</strong><p>Sales, COGS, goods receipts, supplier invoices and expenses create ledger postings.</p></div>}
        </div></details>

        <details className="surface-card finance-tool-disclosure">
          <summary><span><strong>Profit & loss and balance sheet</strong><small>Review income, expenses and the cumulative financial position.</small></span><b>Open section ⌄</b></summary><div className="finance-disclosure-body">
          <h3>Profit & loss</h3>
          <div className="table-wrap"><table><thead><tr><th>Account</th><th>Type</th><th>Net amount</th></tr></thead>
            <tbody>{profitLoss.map((row) => <tr key={row.code}><td>{row.code} · {row.name}</td><td>{row.account_type}</td><td>{money(row.net_amount_minor,workspace.default_currency)}</td></tr>)}</tbody>
          </table></div>
          <h3>Balance sheet</h3>
          <div className="table-wrap"><table><thead><tr><th>Account</th><th>Type</th><th>Balance</th></tr></thead>
            <tbody>{balanceSheet.map((row) => <tr key={row.code}><td>{row.code} · {row.name}</td><td>{row.account_type}</td><td>{money(row.balance_minor,workspace.default_currency)}</td></tr>)}</tbody>
          </table></div>
        </div></details>
      </div>

      <details className="surface-card finance-tool-disclosure">
        <summary><span><strong>Bank reconciliation</strong><small>Add accounts, import statement lines and match them to posted ledger movements.</small></span><b>Open section ⌄</b></summary><div className="finance-disclosure-body">
        <div className="content-columns">
          <form action={createBankAccountAction} className="stack-form">
            <h3>Add bank account</h3>
            <label>Name<input name="name" required minLength={2} maxLength={120} /></label>
            <label>Bank name<input name="bank_name" maxLength={120} /></label>
            <label>Account last four digits<input name="account_last4" pattern="[0-9]{4}" maxLength={4} /></label>
            <label>Linked ledger asset<select name="ledger_account_id" required>
              {cashAccounts.map((account) => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}
            </select></label>
            <label>Currency<input name="currency" defaultValue={workspace.default_currency} pattern="[A-Z]{3}" required /></label>
            <button className="secondary-button" type="submit">Add bank account</button>
          </form>

          <form action={createBankReconciliationAction} className="stack-form">
            <h3>Start reconciliation</h3>
            <label>Bank account<select name="bank_account_id" required>
              {bankAccounts.map((account) => <option key={account.id} value={account.id}>{account.name} ···{account.account_last4 || '----'}</option>)}
            </select></label>
            <label>Period start<input name="period_start" type="date" required /></label>
            <label>Period end<input name="period_end" type="date" required /></label>
            <label>Opening balance (minor units)<input name="opening_minor" type="number" required /></label>
            <label>Closing balance (minor units)<input name="closing_minor" type="number" required /></label>
            <button className="secondary-button" type="submit" disabled={!bankAccounts.length}>Create reconciliation</button>
          </form>
        </div>

        {reconciliations.map((reconciliation) => (
          <article className="invitation-row" key={reconciliation.id}>
            <div className="invitation-details">
              <strong>{bankName(reconciliation.bank_account_id)} · {reconciliation.status}</strong>
              <small>{reconciliation.period_start} to {reconciliation.period_end}</small>
              <small>Opening {money(reconciliation.statement_opening_minor,workspace.default_currency)} · Closing {money(reconciliation.statement_closing_minor,workspace.default_currency)}</small>
            </div>
            {reconciliation.status === 'in_progress' ? (
              <div className="content-columns">
                <form action={addBankStatementLineAction} className="stack-form">
                  <input type="hidden" name="reconciliation_id" value={reconciliation.id} />
                  <label>Transaction date<input name="transaction_date" type="date" required /></label>
                  <label>Description<input name="description" required maxLength={240} /></label>
                  <label>Signed amount (minor)<input name="amount_minor" type="number" required /></label>
                  <label>Reference<input name="transaction_reference" maxLength={180} /></label>
                  <button className="table-action" type="submit">Add statement line</button>
                </form>
                <div className="stack-form">
                  {statementLines.filter((line) => line.reconciliation_id === reconciliation.id).map((line) => (
                    <article key={line.id}>
                      <strong>{line.description} · {money(line.amount_minor,workspace.default_currency)}</strong>
                      <small>{line.transaction_date} · {line.transaction_reference || 'No reference'} · {line.matched_journal_line_id ? 'Matched' : 'Unmatched'}</small>
                      {!line.matched_journal_line_id ? (
                        <form action={matchBankStatementLineAction} className="stack-form">
                          <input type="hidden" name="statement_line_id" value={line.id} />
                          <label>Matching ledger line<select name="journal_line_id" required>
                            {journalLines.filter((jl) => !statementLines.some((other) => other.matched_journal_line_id === jl.id)).map((jl) => (
                              <option key={jl.id} value={jl.id}>{accountName(jl.account_id)} · Dr {jl.debit_minor} / Cr {jl.credit_minor}</option>
                            ))}
                          </select></label>
                          <button className="table-action" type="submit">Match line</button>
                        </form>
                      ) : null}
                    </article>
                  ))}
                  <form action={completeBankReconciliationAction}>
                    <input type="hidden" name="reconciliation_id" value={reconciliation.id} />
                    <button className="table-action" type="submit">Complete reconciliation</button>
                  </form>
                </div>
              </div>
            ) : null}
          </article>
        ))}
      </div></details>
      <p className="fine-print">All amounts are stored in the workspace currency&apos;s minor units. For NGN, 100 minor units equal ₦1.00. Posted ledger entries cannot be edited or deleted; use a reversing journal with an audit reason.</p>
    </>
  );
}
