import Link from 'next/link';
import { createCustomerAction } from '@/app/actions/merchant';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';

type Props = { searchParams: Promise<{ error?: string; created?: string; query?: string; page?: string }> };
type CustomerRow = { id: string; full_name: string | null; email: string | null; phone: string | null; created_at: string };

export default async function CustomersPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (role === 'cashier') redirect('/pos');

  const searchTerm = typeof params.query === 'string' ? params.query.trim().slice(0, 80) : '';
  const parsedPage = Number.parseInt(params.page ?? '1', 10);
  const pageSize = 25;
  const requestedPage = Number.isSafeInteger(parsedPage) && parsedPage > 0 ? Math.min(parsedPage, 10000) : 1;
  const safeSearch = searchTerm.replace(/[\\\\%_,()]/g, (character) => '\\\\' + character);
  const buildCustomerQuery = () => {
    let query = supabase.from('commerce_customers')
      .select('id,full_name,email,phone,created_at', { count: 'exact' })
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false });
    if (searchTerm) {
      query = query.or(
        'full_name.ilike.%' + safeSearch + '%,email.ilike.%' + safeSearch + '%,phone.ilike.%' + safeSearch + '%'
      );
    }
    return query;
  };
  let customers = await buildCustomerQuery().range((requestedPage - 1) * pageSize, requestedPage * pageSize - 1);
  const totalCount = customers.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const currentPage = Math.min(requestedPage, totalPages);
  if (currentPage !== requestedPage) {
    customers = await buildCustomerQuery().range((currentPage - 1) * pageSize, currentPage * pageSize - 1);
  }
  const pageParams = new URLSearchParams();
  if (searchTerm) pageParams.set('query', searchTerm);
  const pageHref = (page: number) => {
    const next = new URLSearchParams(pageParams);
    next.set('page', String(page));
    return '/customers?' + next.toString();
  };

  return (
    <>
      <div className="page-heading"><div><p className="eyebrow">RELATIONSHIPS</p><h1>Customers</h1><p className="muted">Keep buyer details together across your sales channels.</p></div></div>
      {params.created ? <p className="notice-success">Customer added.</p> : null}
      {params.error ? <p className="notice-error">Add at least one contact detail and try again.</p> : null}
      <div className="content-columns">
        <section className="surface-card"><div className="section-heading"><div><h2>Customer list</h2><p className="muted">{totalCount} customer profiles · Page {currentPage} of {totalPages}</p></div></div>
          <form method="get" action="/customers" className="catalogue-filter-form">
            <label>Search customers<input type="search" name="query" defaultValue={searchTerm} maxLength={80} placeholder="Name, email or phone" /></label>
            <button className="secondary-button" type="submit">Search</button>
            {searchTerm ? <Link className="table-action" href="/customers">Clear</Link> : null}
          </form>
          {customers.data?.length ? <div className="customer-list">{customers.data.map((customer: CustomerRow) => <article className="customer-row" key={customer.id}><span className="customer-avatar">{(customer.full_name || customer.email || customer.phone || '?').slice(0,1).toUpperCase()}</span><div><strong>{customer.full_name || 'Unnamed customer'}</strong><small>{customer.email || 'No email'} · {customer.phone || 'No phone'}</small></div><small>{new Date(customer.created_at).toLocaleDateString()}</small></article>)}</div> : <div className="empty-state"><span className="empty-icon">♙</span><strong>{searchTerm ? 'No matching customers' : 'No customers added'}</strong><p>{searchTerm ? 'Try a different name, email or phone number.' : 'Buyers can be added here or during order capture.'}</p></div>}
          {totalPages > 1 ? <nav className="catalogue-pagination" aria-label="Customer pages">
            {currentPage > 1 ? <Link className="secondary-button" href={pageHref(currentPage - 1)}>Previous</Link> : <span />}
            <span>Page {currentPage} of {totalPages}</span>
            {currentPage < totalPages ? <Link className="secondary-button" href={pageHref(currentPage + 1)}>Next</Link> : <span />}
          </nav> : null}
        </section>
        <section className="surface-card form-card"><div className="section-heading"><div><h2>Add a customer</h2><p className="muted">Name, email or phone is enough to save a profile.</p></div></div>
          <form action={createCustomerAction} className="stack-form">
            <label>Full name<input name="full_name" maxLength={160} placeholder="Customer name" /></label>
            <label>Email<input name="email" type="email" maxLength={254} placeholder="name@example.com" /></label>
            <label>Phone<input name="phone" type="tel" maxLength={40} placeholder="+234 ..." /></label>
            <button className="primary-button" type="submit">Save customer</button>
          </form>
        </section>
      </div>
    </>
  );
}
