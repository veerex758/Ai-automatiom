import { createProductAction, updateProductAction } from '@/app/actions/merchant';
import { getMerchantContext } from '@/lib/merchant';
import { canManageCatalogue } from '@/lib/merchant-permissions';
import { formatMinorAmount } from '@/lib/money';

type Props = { searchParams: Promise<{ error?: string; created?: string; updated?: string }> };
type ProductVariant = { id: string; sku: string | null; title: string; price_minor: number; currency: string };
type ProductRow = { id: string; title: string; description: string | null; status: string; created_at: string; commerce_product_variants?: ProductVariant[] };

export default async function ProductsPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  const canEditCatalogue = canManageCatalogue(role);
  const [products, locations] = await Promise.all([
    supabase.from('commerce_products').select('id,title,description,status,created_at,commerce_product_variants(id,sku,title,price_minor,currency)').eq('workspace_id', workspace.id).order('created_at', { ascending: false }),
    supabase.from('commerce_inventory_locations').select('id,name').eq('workspace_id', workspace.id).order('created_at')
  ]);

  return (
    <>
      <div className="page-heading"><div><p className="eyebrow">CATALOGUE</p><h1>Products</h1><p className="muted">Manage what you sell, how much it costs and how it is stocked.</p></div>{canEditCatalogue ? <a className="secondary-button" href="#new-product">＋ New product</a> : null}</div>
      {params.created ? <p className="notice-success">Product added successfully.</p> : null}
      {params.updated ? <p className="notice-success">Product changes saved.</p> : null}
      {params.error === 'permission' ? <p className="notice-error">Your role does not permit catalogue changes.</p> : params.error ? <p className="notice-error">We could not save that product. Check the details and SKU uniqueness.</p> : null}
      <div className="content-columns">
        <section className="surface-card">
          <div className="section-heading"><div><h2>Your catalogue</h2><p className="muted">{products.data?.length ?? 0} products in this workspace</p></div></div>
          {products.data?.length ? <div className="product-list">{products.data.map((product: ProductRow) => {
            const variant = product.commerce_product_variants?.[0];
            return <article className="product-row product-management-row" key={product.id}>
              <div className="product-placeholder">◇</div>
              <div className="product-details">
                <strong>{product.title}</strong>
                <small>{variant?.sku || 'No SKU'} · {variant ? formatMinorAmount(variant.price_minor, variant.currency) : 'No price'}</small>
                <p>{product.description || 'No description added.'}</p>
                {canEditCatalogue ? <details className="product-edit-details">
                  <summary>Edit product</summary>
                  {variant ? <form action={updateProductAction} className="stack-form product-edit-form">
                    <input type="hidden" name="product_id" value={product.id} />
                    <input type="hidden" name="variant_id" value={variant.id} />
                    <label>Product name<input name="title" defaultValue={product.title} required maxLength={200} /></label>
                    <label>Description<textarea name="description" defaultValue={product.description ?? ''} rows={2} maxLength={5000} /></label>
                    <div className="form-row">
                      <label>SKU<input name="sku" defaultValue={variant.sku ?? ''} maxLength={80} /></label>
                      <label>Price ({workspace.default_currency})<input name="price" inputMode="decimal" defaultValue={(Number(variant.price_minor) / 100).toFixed(2)} required /></label>
                    </div>
                    <label>Catalogue status<select name="status" defaultValue={product.status}><option value="draft">Draft</option><option value="active">Active</option><option value="archived">Archived</option></select></label>
                    <button className="secondary-button" type="submit">Save product</button>
                  </form> : <p className="fine-print">This product has no default variant to edit.</p>}
                </details> : null}
              </div>
              <span className={`status-pill status-${product.status}`}>{product.status}</span>
            </article>;
          })}</div> : <div className="empty-state"><span className="empty-icon">◇</span><strong>Your catalogue is waiting</strong><p>Add a product to start tracking its price and stock.</p></div>}
        </section>
        {canEditCatalogue ? <section className="surface-card form-card" id="new-product">
          <div className="section-heading"><div><h2>Add a product</h2><p className="muted">A product starts with one default variant.</p></div></div>
          <form action={createProductAction} className="stack-form">
            <label>Product name<input name="title" required maxLength={200} placeholder="e.g. Everyday trainers" /></label>
            <label>Description<textarea name="description" rows={3} placeholder="What should customers know?" /></label>
            <label>SKU <input name="sku" maxLength={80} placeholder="Optional stock code" /></label>
            <div className="form-row"><label>Price ({workspace.default_currency})<input name="price" inputMode="decimal" required placeholder="e.g. 12500.00" /></label><label>Opening stock<input name="initial_stock" type="number" min="0" step="1" defaultValue="0" required /></label></div>
            <label>Stock location<select name="location_id" required>{(locations.data ?? []).map((location: { id: string; name: string }) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
            <button className="primary-button" type="submit">Save product</button>
          </form>
        </section> : <p className="notice-info">Your role has read-only catalogue access. Owners, admins and managers can create or edit products.</p>}
      </div>
    </>
  );
}
