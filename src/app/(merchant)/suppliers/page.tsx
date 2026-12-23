import { redirect } from 'next/navigation';
import { createSupplierAction } from '@/app/actions/business-operations';
import { getMerchantContext } from '@/lib/merchant';
import { canAccessPurchasing } from '@/lib/merchant-permissions';

type Props = { searchParams: Promise<{ error?: string; created?: string }> };
type Supplier = {
  id: string;
  display_name: string;
  legal_name: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  tax_id: string | null;
  payment_terms_days: number;
  status: string;
  notes: string | null;
};

export default async function SuppliersPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canAccessPurchasing(role)) redirect('/dashboard');

  const { data, error } = await supabase.from('commerce_suppliers')
    .select('id,display_name,legal_name,email,phone,website,tax_id,payment_terms_days,status,notes')
    .eq('workspace_id', workspace.id)
    .order('display_name');
  const suppliers = (data ?? []) as Supplier[];

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">SUPPLIER RELATIONSHIPS</p>
          <h1>Suppliers</h1>
          <p className="muted">Maintain your supplier directory, contacts, payment terms and purchasing relationships.</p>
        </div>
      </div>
      {params.created ? <p className="notice-success">Supplier added to this workspace.</p> : null}
      {params.error ? <p className="notice-error">The supplier could not be saved. Check your details and permissions.</p> : null}
      {error ? <p className="notice-error">Supplier records could not be loaded.</p> : null}

      <div className="content-columns">
        <section className="surface-card">
          <div className="section-heading">
            <div><h2>Supplier directory</h2><p className="muted">{suppliers.length} supplier records</p></div>
          </div>
          {suppliers.length ? (
            <div className="invitation-list">
              {suppliers.map((supplier) => (
                <article className="invitation-row" key={supplier.id}>
                  <div className="invitation-details">
                    <strong>{supplier.display_name}</strong>
                    {supplier.legal_name ? <small>{supplier.legal_name}</small> : null}
                    <small>{supplier.email || 'No email'} · {supplier.phone || 'No phone'}</small>
                    <small>{supplier.website || 'No website'} · {supplier.payment_terms_days} day payment terms</small>
                    {supplier.tax_id ? <small>Tax ID: {supplier.tax_id}</small> : null}
                    {supplier.notes ? <small>{supplier.notes}</small> : null}
                  </div>
                  <span className={supplier.status === 'active' ? 'status-pill status-active' : 'status-pill status-draft'}>{supplier.status}</span>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-state"><strong>No suppliers yet</strong><p>Add a supplier to begin purchasing and invoice tracking.</p></div>
          )}
        </section>

        <section className="surface-card form-card">
          <div className="section-heading">
            <div><h2>Add supplier</h2><p className="muted">Supplier records are private to this business workspace.</p></div>
          </div>
          <form action={createSupplierAction} className="stack-form">
            <label>Supplier display name<input name="display_name" minLength={2} maxLength={160} required placeholder="e.g. North Central Distributors" /></label>
            <label>Legal name<input name="legal_name" maxLength={180} placeholder="Registered legal entity" /></label>
            <label>Email<input name="email" type="email" maxLength={254} /></label>
            <label>Phone<input name="phone" type="tel" maxLength={40} /></label>
            <label>Website<input name="website" type="url" maxLength={240} placeholder="https://supplier.example" /></label>
            <label>Tax identification number<input name="tax_id" maxLength={100} /></label>
            <label>Payment terms (days)<input name="payment_terms_days" type="number" min="0" max="365" defaultValue="30" required /></label>
            <label>Notes<textarea name="notes" rows={3} maxLength={2000} /></label>
            <button className="primary-button" type="submit">Save supplier</button>
          </form>
        </section>
      </div>
    </>
  );
}
