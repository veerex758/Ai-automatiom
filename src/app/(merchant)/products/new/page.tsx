import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { canManageCatalogue } from '@/lib/merchant-permissions';
import NewProductForm from '../new-product-form';

type Props = { searchParams: Promise<{ error?: string }> };
type CategoryRow = { id: string; name: string; parent_id: string | null; is_active: boolean };

export default async function NewProductPage({ searchParams }: Props) {
  const { error } = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (role === 'cashier') redirect('/pos');

  if (!canManageCatalogue(role)) {
    return (
      <section className="surface-card product-access-message">
        <p className="eyebrow">CATALOGUE</p>
        <h1>Product creation is restricted</h1>
        <p className="muted">Your current role can view the catalogue. Ask a workspace owner or admin for product-management access.</p>
        <Link className="secondary-button" href="/products">Back to products</Link>
      </section>
    );
  }

  const [locations, categoriesResult] = await Promise.all([
    supabase.from('commerce_inventory_locations').select('id,name').eq('workspace_id', workspace.id).order('created_at'),
    supabase.from('commerce_product_categories').select('id,name,parent_id,is_active').eq('workspace_id', workspace.id).order('sort_order').order('name').limit(500)
  ]);

  const categoryRows = (categoriesResult.data ?? []) as CategoryRow[];
  const categoryById = new Map(categoryRows.map((item) => [item.id, item]));
  const categoryOptions = categoryRows.map((item) => {
    let depth = 0;
    let parent = item.parent_id ? categoryById.get(item.parent_id) : undefined;
    const seen = new Set<string>();
    while (parent && !seen.has(parent.id)) {
      seen.add(parent.id);
      depth += 1;
      parent = parent.parent_id ? categoryById.get(parent.parent_id) : undefined;
    }
    return { id: item.id, name: item.name, depth: Math.min(depth, 5), is_active: item.is_active };
  });

  const postCreateWarning = ['taxonomy_save', 'shipping_weight', 'variant_lookup'].includes(error ?? '');

  const errorMessages: Record<string, string> = {
    taxonomy_invalid: 'Check the category and tags. Use a category up to 80 characters and up to 20 valid tags.',
    invalid: 'Check the product name, price, cost, opening stock and stock location.',
    save: 'The product could not be saved. Check the details and try again.',
    taxonomy_save: 'The product was created, but category or tag details could not be saved.',
    shipping_weight: 'The product was created, but its cost or shipping weight could not be saved.',
    variant_lookup: 'The product was created, but its default variant could not be loaded.'
  };

  return (
    <>
      <nav className="page-breadcrumb" aria-label="Breadcrumb">
        <Link href="/products">Products</Link><span aria-hidden="true">/</span><span>Add product</span>
      </nav>
      <div className="page-heading">
        <div>
          <p className="eyebrow">CATALOGUE · NEW ITEM</p>
          <h1>Add a product</h1>
          <p className="muted">Add the essentials first. You can manage images and extra variants after saving.</p>
        </div>
      </div>
      {postCreateWarning ? (
        <section className="surface-card product-access-message">
          <p className="eyebrow">PRODUCT CREATED</p>
          <h2>The product is already in your catalogue.</h2>
          <p className="muted">{errorMessages[error ?? '']}</p>
          <p className="muted">Open the product record to review its category, tags, unit cost and shipping details. Do not submit a second product.</p>
          <Link className="primary-button link-button" href="/products">Open product catalogue <span aria-hidden="true">→</span></Link>
        </section>
      ) : (
        <>
          {error && errorMessages[error] ? <p className="notice-error" role="alert">{errorMessages[error]}</p> : null}
          <div className="product-create-layout">
            <section className="surface-card form-card product-create-card">
              <div className="section-heading">
                <div><h2>Product information</h2><p className="muted">Fields marked as required must be completed before saving.</p></div>
              </div>
              <NewProductForm
                currency={workspace.default_currency}
                locations={(locations.data ?? []).map((location: { id: string; name: string }) => ({ id: location.id, name: location.name }))}
                categories={categoryOptions}
              />
            </section>
          </div>
        </>
      )}
    </>
  );
}
