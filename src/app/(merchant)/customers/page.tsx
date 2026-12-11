import { createCustomerAction } from '@/app/actions/merchant';
import { getMerchantContext } from '@/lib/merchant';

type Props = { searchParams: Promise<{ error?: string; created?: string }> };
type CustomerRow = { id: string; full_name: string | null; email: string | null; phone: string | null; created_at: string };
type CustomerRow = { id: string; full_name: string | null; email: string | null; phone: string | null; created_at: string };

export default async function CustomersPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace } = await getMerchantContext();
  const customers = await supabase.from('commerce_customers').select('id,full_name,email,phone,created_at').eq('workspace_id', workspace.id).order('created_at', { ascending: false });

  return (
    <>
      <div className="page-heading"><div><p className="eyebrow">RELATIONSHIPS</p><h1>Customers</h1><p className="muted">Keep buyer details together across your sales channels.</p></div></div>
      {params.created ? <p className="notice-success">Customer added.</p> : null}
      {params.error ? <p className="notice-error">Add at least one contact detail and try again.</p> : null}
      <div className="content-columns">
        <section className="surface-card"><div className="section-heading"><div><h2>Customer list</h2><p className="muted">{customers.data?.length ?? 0} customer profiles</p></div></div>
          {customers.data?.length ? <div className="customer-list">{customers.data.map((customer: CustomerRow) => <article className="customer-row" key={customer.id}><span className="customer-avatar">{(customer.full_name || customer.email || customer.phone || '?').slice(0,1).toUpperCase()}</span><div><strong>{customer.full_name || 'Unnamed customer'}</strong><small>{customer.email || 'No email'} · {customer.phone || 'No phone'}</small></div><small>{new Date(customer.created_at).toLocaleDateString()}</small></article>)}</div> : <div className="empty-state"><span className="empty-icon">♙</span><strong>No customers added</strong><p>Buyers can be added here or during order capture.</p></div>}
        </section>
        <section className="surface-card form-card"><div className="section-heading"><div><h2>Add a customer</h2><p className="muted">Name, email or phone is enough to save a profile.</p></div></div>
          <form action={createCustomerAction} className="stack-form">
            <label>Full name<input name="full_name" maxLength={160} placeholder="Customer name" /></label>
            <label>Email<input name="email" type="email" placeholder="name@example.com" /></label>
            <label>Phone<input name="phone" type="tel" maxLength={40} placeholder="+234 ..." /></label>
            <button className="primary-button" type="submit">Save customer</button>
          </form>
        </section>
      </div>
    </>
  );
}
