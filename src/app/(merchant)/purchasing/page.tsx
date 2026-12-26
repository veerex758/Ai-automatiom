import { redirect } from 'next/navigation';
import {
  createPurchaseOrderAction,
  submitPurchaseOrderAction,
  decidePurchaseOrderAction,
  receivePurchaseOrderAction,
  createSupplierInvoiceAction,
  paySupplierInvoiceAction
} from '@/app/actions/business-operations';
import { getMerchantContext } from '@/lib/merchant';
import { canAccessPurchasing } from '@/lib/merchant-permissions';

type Props = { searchParams: Promise<{ error?: string; created?: string; submitted?: string; decision?: string; received?: string; invoice?: string; payment?: string }> };
type Supplier = { id: string; display_name: string; status: string; payment_terms_days: number };
type Location = { id: string; name: string };
type Variant = { id: string; sku: string | null; title: string; product_id: string };
type PurchaseOrder = {
  id: string; reference: string; status: string; supplier_id: string;
  destination_location_id: string; total_minor: number; currency: string;
  expected_at: string | null; requested_by: string; created_at: string;
};
type PurchaseItem = {
  id: string; purchase_order_id: string; variant_id: string;
  quantity_ordered: number; quantity_received: number; unit_cost_minor: number;
};
type Invoice = {
  id: string; supplier_id: string; purchase_order_id: string; invoice_number: string;
  invoice_date: string; due_date: string | null; amount_minor: number; paid_minor: number;
  currency: string; status: string;
};
type PaymentAccount = { account_id: string; code: string; name: string; currency: string };

function money(minor: number, currency: string) {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 2 }).format(minor / 100);
}

export default async function PurchasingPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role, user } = await getMerchantContext();
  if (!canAccessPurchasing(role)) redirect('/dashboard');

  const [supplierResult, locationResult, variantResult, orderResult, invoiceResult, accountResult] = await Promise.all([
    supabase.from('commerce_suppliers')
      .select('id,display_name,status,payment_terms_days')
      .eq('workspace_id', workspace.id).eq('status', 'active').order('display_name'),
    supabase.from('commerce_inventory_locations').select('id,name')
      .eq('workspace_id', workspace.id).order('name'),
    supabase.from('commerce_product_variants').select('id,sku,title,product_id')
      .eq('workspace_id', workspace.id).order('created_at'),
    supabase.from('commerce_purchase_orders')
      .select('id,reference,status,supplier_id,destination_location_id,total_minor,currency,expected_at,requested_by,created_at')
      .eq('workspace_id', workspace.id).order('created_at', { ascending: false }).limit(100),
    supabase.from('commerce_supplier_invoices')
      .select('id,supplier_id,purchase_order_id,invoice_number,invoice_date,due_date,amount_minor,paid_minor,currency,status')
      .eq('workspace_id', workspace.id).order('invoice_date', { ascending: false }).limit(100),
    supabase.rpc('get_commerce_supplier_payment_accounts', { p_workspace_id: workspace.id })
  ]);

  const suppliers = (supplierResult.data ?? []) as Supplier[];
  const locations = (locationResult.data ?? []) as Location[];
  const variants = (variantResult.data ?? []) as Variant[];
  const orders = (orderResult.data ?? []) as PurchaseOrder[];
  const invoices = (invoiceResult.data ?? []) as Invoice[];
  const paymentAccounts = (Array.isArray(accountResult.data) ? accountResult.data : []) as PaymentAccount[];

  const itemResult = orders.length
    ? await supabase.from('commerce_purchase_order_items')
        .select('id,purchase_order_id,variant_id,quantity_ordered,quantity_received,unit_cost_minor')
        .eq('workspace_id', workspace.id).in('purchase_order_id', orders.map((o) => o.id))
    : { data: [] };
  const items = (itemResult.data ?? []) as PurchaseItem[];
  const supplierName = (id: string) => suppliers.find((x) => x.id === id)?.display_name ?? 'Supplier';
  const locationName = (id: string) => locations.find((x) => x.id === id)?.name ?? 'Warehouse';
  const variantName = (id: string) => {
    const variant = variants.find((x) => x.id === id);
    return variant ? (variant.sku || variant.title || 'Product') : 'Product';
  };
  const canCreate = ['owner','admin','manager','purchasing_agent','purchasing_manager'].includes(role);
  const canApprove = ['owner','admin','purchasing_manager'].includes(role);
  const canReceive = ['owner','admin','manager','warehouse_operator'].includes(role);
  const canPay = ['owner','admin','purchasing_manager','finance_manager'].includes(role);

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">SUPPLY CHAIN</p>
          <h1>Purchasing</h1>
          <p className="muted">Prepare orders, require independent approval, receive goods into inventory, then track supplier invoices and settlements.</p>
        </div>
      </div>
      {params.created ? <p className="notice-success">Purchase order draft created.</p> : null}
      {params.submitted ? <p className="notice-success">Purchase order submitted for approval.</p> : null}
      {params.decision ? <p className="notice-success">Purchase order decision recorded.</p> : null}
      {params.received ? <p className="notice-success">Goods receipt recorded; inventory and the ledger were updated.</p> : null}
      {params.invoice ? <p className="notice-success">Supplier invoice recorded against received goods.</p> : null}
      {params.payment ? <p className="notice-success">Supplier payment recorded against the invoice.</p> : null}
      {params.error ? <p className="notice-error">The purchasing operation could not be completed. Check its status, quantity, amount and permissions.</p> : null}

      <div className="content-columns">
        <details className="surface-card workflow-disclosure">
<summary><span><strong>Create purchase order</strong><small>Start a draft for independent approval and goods receipt.</small></span><b>Open section ⌄</b></summary><div className="workflow-disclosure-body">div></div>
          {canCreate ? (
            <form action={createPurchaseOrderAction} className="stack-form">
              <label>Supplier<select name="supplier_id" required>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.display_name} · {s.payment_terms_days} day terms</option>)}
              </select></label>
              <label>Destination warehouse<select name="destination_location_id" required>
                {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
              </select></label>
              <div className="section-heading"><div><h3>Purchase line items</h3><p className="muted">Add up to four variants to this purchase order. Unit costs are entered in the workspace currency&apos;s minor units.</p></div></div>
              {Array.from({ length: 4 }, (_, index) => (
                <div className="content-columns" key={index}>
                  <label>Product variant {index + 1}<select name="variant_id" required={index === 0} defaultValue=""><option value="">Choose a variant</option>
                    {variants.map((variant) => <option key={variant.id} value={variant.id}>{variant.sku || variant.title} · {variant.title}</option>)}
                  </select></label>
                  <label>Quantity<input name="quantity" type="number" min="1" max="1000000" required={index === 0} /></label>
                  <label>Unit cost (minor units)<input name="unit_cost_minor" type="number" min="0" max="2000000000" step="1" required={index === 0} /></label>
                </div>
              ))}
              <label>Expected delivery<input name="expected_at" type="date" /></label>
              <label>Purchase notes<input name="notes" maxLength={500} placeholder="Quote number, delivery terms or internal request" /></label>
              <button className="primary-button" type="submit" disabled={!suppliers.length || !locations.length || !variants.length}>Create draft</button>
            </form>
          ) : <p className="notice-info">Your role can view purchasing activity but cannot create orders.</p>}
          {supplierResult.error || locationResult.error || variantResult.error ? <p className="notice-error">Supplier, warehouse or catalogue options could not be loaded.</p> : null}
        </div></details>

        <section className="surface-card">
          <div className="section-heading"><div><h2>Purchase order pipeline</h2><p className="muted">{orders.length} recent purchasing commitments</p></div></div>
          {orders.length ? (
            <div className="invitation-list">
              {orders.map((order) => {
                const orderItems = items.filter((item) => item.purchase_order_id === order.id);
                return (
                  <article className="invitation-row" key={order.id}>
                    <div className="invitation-details">
                      <strong>{order.reference} · {order.status.replaceAll('_',' ')}</strong>
                      <small>{supplierName(order.supplier_id)} → {locationName(order.destination_location_id)}</small>
                      <small>{money(order.total_minor, order.currency)} · {orderItems.length} line item(s)</small>
                      <small>Requested by {order.requested_by === user.id ? 'you' : order.requested_by.slice(0,8)}
                        {order.expected_at ? ' · expected ' + order.expected_at : ''}</small>
                      {orderItems.map((item) => (
                        <div className="fine-print" key={item.id}>
                          {variantName(item.variant_id)} · {item.quantity_received}/{item.quantity_ordered} received · {money(item.unit_cost_minor,order.currency)} each
                        </div>
                      ))}
                      {canReceive && ['approved','partially_received','overdue'].includes(order.status)
                        && orderItems.some((item) => item.quantity_received < item.quantity_ordered) ? (
                        <details className="workflow-inline-disclosure"><summary>Receive goods<span>Enter quantities for this delivery.</span></summary><form action={receivePurchaseOrderAction} className="stack-form">
                          <input type="hidden" name="purchase_order_id" value={order.id} />
                          <div className="section-heading"><div><h4>Receive goods</h4><p className="muted">Enter quantities for this delivery. Leave zero for items not included.</p></div></div>
                          {orderItems.filter((item) => item.quantity_received < item.quantity_ordered).map((item) => (
                            <div className="content-columns" key={item.id}>
                              <input type="hidden" name="item_id" value={item.id} />
                              <label>{variantName(item.variant_id)} · remaining {item.quantity_ordered-item.quantity_received}
                                <input name="quantity" type="number" min="0" max={item.quantity_ordered-item.quantity_received} defaultValue="0" required />
                              </label>
                            </div>
                          ))}
                          <label>Receipt note<input name="notes" maxLength={500} /></label>
                          <button className="table-action" type="submit">Record selected received quantities</button>
                        </form></details>
                      ) : null}
                    </div>
                    <div className="stack-form" style={{ minWidth: '132px' }}>
                      {canCreate && order.status === 'draft' ? (
                        <form action={submitPurchaseOrderAction}>
                          <input type="hidden" name="purchase_order_id" value={order.id} />
                          <button className="table-action" type="submit">Submit</button>
                        </form>
                      ) : null}
                      {canApprove && order.status === 'pending_approval' && order.requested_by !== user.id ? (
                        <>
                          <form action={decidePurchaseOrderAction}>
                            <input type="hidden" name="purchase_order_id" value={order.id} />
                            <input type="hidden" name="decision" value="approved" />
                            <button className="table-action" type="submit">Approve</button>
                          </form>
                          <form action={decidePurchaseOrderAction}>
                            <input type="hidden" name="purchase_order_id" value={order.id} />
                            <input type="hidden" name="decision" value="rejected" />
                            <button className="table-action" type="submit">Reject</button>
                          </form>
                        </>
                      ) : null}
                      {['partially_received','received'].includes(order.status) && canPay ? (
                        <details className="workflow-inline-disclosure"><summary>Record supplier invoice<span>Attach an invoice to received goods.</span></summary><form action={createSupplierInvoiceAction} className="stack-form">
                          <input type="hidden" name="purchase_order_id" value={order.id} />
                          <label>Invoice number<input name="invoice_number" required /></label>
                          <label>Invoice amount (minor)<input name="amount_minor" type="number" min="1" max={order.total_minor} required /></label>
                          <label>Invoice date<input name="invoice_date" type="date" /></label>
                          <label>Due date<input name="due_date" type="date" /></label>
                          <button className="table-action" type="submit">Record invoice</button>
                        </form></details>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : <div className="empty-state"><strong>No purchase orders yet</strong><p>Create a draft to begin the approval and receiving workflow.</p></div>}
        </section>
      </div>

      <section className="surface-card">
        <div className="section-heading"><div><h2>Supplier invoices & payments</h2><p className="muted">Payment balances remain tied to approved supplier invoices and ledger entries.</p></div></div>
        {invoices.length ? (
          <div className="invitation-list">
            {invoices.map((invoice) => (
              <article className="invitation-row" key={invoice.id}>
                <div className="invitation-details">
                  <strong>{invoice.invoice_number} · {invoice.status.replaceAll('_',' ')}</strong>
                  <small>{supplierName(invoice.supplier_id)} · PO {orders.find((o) => o.id === invoice.purchase_order_id)?.reference ?? '—'}</small>
                  <small>{money(invoice.paid_minor,invoice.currency)} paid of {money(invoice.amount_minor,invoice.currency)} · due {invoice.due_date ?? 'not set'}</small>
                </div>
                {canPay && ['posted','partially_paid'].includes(invoice.status) && invoice.paid_minor < invoice.amount_minor && paymentAccounts.length ? (
                  <details className="workflow-inline-disclosure"><summary>Record supplier payment<span>Apply a settlement to the approved invoice.</span></summary><form action={paySupplierInvoiceAction} className="stack-form">
                    <input type="hidden" name="invoice_id" value={invoice.id} />
                    <label>Payment amount (minor)<input name="amount_minor" type="number" min="1" max={invoice.amount_minor-invoice.paid_minor} required /></label>
                    <label>Settlement account<select name="cash_account_id" required>
                      {paymentAccounts.map((account) => <option key={account.account_id} value={account.account_id}>{account.code} · {account.name}</option>)}
                    </select></label>
                    <label>Method<select name="payment_method" defaultValue="bank_transfer">
                      <option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option><option value="card">Card</option><option value="other">Other</option>
                    </select></label>
                    <label>Transaction reference<input name="transaction_reference" required maxLength={180} /></label>
                    <button className="table-action" type="submit">Record payment</button>
                  </form></details>
                ) : null}
              </article>
            ))}
          </div>
        ) : <div className="empty-state"><strong>No supplier invoices recorded</strong><p>Create an invoice after goods have been received.</p></div>}
        {accountResult.error && canPay ? <p className="notice-error">Settlement accounts could not be loaded.</p> : null}
      </section>
    </>
  );
}
