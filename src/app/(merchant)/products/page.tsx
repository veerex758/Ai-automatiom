import { redirect } from 'next/navigation';
import Link from 'next/link';
import { createProductVariantAction, updateProductAction, updateProductVariantAction, uploadProductMediaAction, removeProductMediaAction } from '@/app/actions/merchant';
import Image from 'next/image';
import { PRODUCT_MEDIA_BUCKET } from '@/lib/product-media';
import { getMerchantContext } from '@/lib/merchant';
import { canManageCatalogue } from '@/lib/merchant-permissions';
import { formatMinorAmount } from '@/lib/money';

type Props = { searchParams: Promise<{ error?: string; created?: string; updated?: string; variant?: string; media?: string; cleanup?: string; ai_media?: string; query?: string; status?: string; category?: string; tag?: string; page?: string }> };
type ProductVariant = { id: string; sku: string | null; title: string; price_minor: number; cost_minor: number; currency: string; shipping_weight_kg: number | null; option_values: Record<string, string> | null };
type CategoryRow = { id: string; name: string; parent_id: string | null; is_active: boolean };
type ProductRow = { id: string; category_id: string | null; title: string; description: string | null; status: string; category: string | null; tags: string[]; created_at: string; media_object_path: string | null; media_url?: string | null; commerce_product_variants?: ProductVariant[] };

export default async function ProductsPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (role === 'cashier') redirect('/pos');
  const canEditCatalogue = canManageCatalogue(role);
  const searchTerm = typeof params.query === 'string' ? params.query.trim().slice(0, 80) : '';
  const requestedStatus = typeof params.status === 'string' ? params.status : 'all';
  const statusFilter = ['all', 'draft', 'active', 'archived'].includes(requestedStatus) ? requestedStatus : 'all';
  const categoryFilter = typeof params.category === 'string' ? params.category.trim().slice(0, 80) : '';
  const tagFilter = typeof params.tag === 'string' ? params.tag.trim().slice(0, 40) : '';
  const parsedPage = Number.parseInt(params.page ?? '1', 10);
  const pageSize = 20;
  const requestedPage = Number.isSafeInteger(parsedPage) && parsedPage > 0 ? Math.min(parsedPage, 10000) : 1;
  const safeSearch = searchTerm.replace(/[\\%_]/g, (character) => '\\' + character);

  let productQuery = supabase.from('commerce_products')
    .select('id,category_id,title,description,status,category,tags,created_at,media_object_path,commerce_product_variants(id,sku,title,price_minor,cost_minor,currency,shipping_weight_kg,option_values)', { count: 'exact' })
    .eq('workspace_id', workspace.id)
    .order('created_at', { ascending: false })
    .order('created_at', { foreignTable: 'commerce_product_variants', ascending: true });

  if (searchTerm) productQuery = productQuery.ilike('title', `%${safeSearch}%`);
  if (statusFilter !== 'all') productQuery = productQuery.eq('status', statusFilter);
  if (categoryFilter) productQuery = productQuery.eq('category', categoryFilter);
  if (tagFilter) productQuery = productQuery.contains('tags', [tagFilter]);

  const [products, locations, categoriesResult] = await Promise.all([
    productQuery.range((requestedPage - 1) * pageSize, requestedPage * pageSize - 1),
    supabase.from('commerce_inventory_locations').select('id,name').eq('workspace_id', workspace.id).order('created_at'),
    supabase.from('commerce_product_categories').select('id,name,parent_id,is_active').eq('workspace_id', workspace.id).order('sort_order').order('name').limit(500)
  ]);

  const categoryRows = (categoriesResult.data ?? []) as CategoryRow[];
  const categoryById = new Map(categoryRows.map((item) => [item.id, item]));
  const categoryOptions = categoryRows.map((item) => {
    let depth = 0;
    let parent = item.parent_id ? categoryById.get(item.parent_id) : undefined;
    const seen = new Set<string>();
    while (parent && !seen.has(parent.id)) { seen.add(parent.id); depth += 1; parent = parent.parent_id ? categoryById.get(parent.parent_id) : undefined; }
    return { id: item.id, name: item.name, depth: Math.min(depth, 5), is_active: item.is_active };
  });
  const catalogueLoadError = products.error;
  if (catalogueLoadError) {
    console.error('Merchant catalogue query failed', {
      workspaceId: workspace.id,
      code: catalogueLoadError.code ?? 'unknown'
    });
  }
  const totalCount = catalogueLoadError ? null : products.count ?? 0;
  const totalPages = Math.max(1, Math.ceil((totalCount ?? 0) / pageSize));
  const currentPage = Math.min(requestedPage, totalPages);
  const pageParams = new URLSearchParams();
  if (searchTerm) pageParams.set('query', searchTerm);
  if (statusFilter !== 'all') pageParams.set('status', statusFilter);
  if (categoryFilter) pageParams.set('category', categoryFilter);
  if (tagFilter) pageParams.set('tag', tagFilter);
  const pageHref = (page: number) => {
    const next = new URLSearchParams(pageParams);
    next.set('page', String(page));
    return '/products?' + next.toString();
  };

  const productRows = catalogueLoadError ? [] : await Promise.all((products.data ?? []).map(async (product: ProductRow) => {
    if (!product.media_object_path) return { ...product, media_url: null };
    const { data } = await supabase.storage.from(PRODUCT_MEDIA_BUCKET)
      .createSignedUrl(product.media_object_path, 300);
    return { ...product, media_url: data?.signedUrl ?? null };
  }));

  return (
    <>
      <div className="page-heading"><div><p className="eyebrow">CATALOGUE</p><h1>Products</h1><p className="muted">Manage what you sell, how much it costs and how it is stocked.</p></div>{canEditCatalogue ? <Link className="secondary-button" href="/products/new">＋ Add product</Link> : null}</div>
      {catalogueLoadError ? <p className="notice-error" role="alert">The catalogue could not be loaded, so Commerce is not showing a false zero count. Your saved products have not been deleted. Refresh the page and retry. Reference code: {catalogueLoadError.code || 'unknown'}.</p> : null}
      {locations.error ? <p className="notice-error" role="alert">Stock locations could not be loaded. Product and variant stock cannot be safely assigned. Reference code: {locations.error.code || 'unknown'}.</p> : null}
      {categoriesResult.error ? <p className="notice-error" role="alert">Product categories could not be loaded. Reference code: {categoriesResult.error.code || 'unknown'}.</p> : null}
      {params.created ? <p className="notice-success">{params.status === 'draft'
        ? 'AI-assisted product draft saved. It is not active and will not appear in your storefront until you review and activate it.'
        : 'Product added successfully.'}</p> : null}
      {params.ai_media === 'failed' ? <p className="notice-error" role="alert">The product draft was saved, but its AI source photo could not be attached. You can upload a product image from the product editor.</p> : null}
      {params.updated ? <p className="notice-success">Product changes saved.</p> : null}
      {params.variant === 'created' ? <p className="notice-success">Product variant added with its opening stock.</p> : null}
      {params.variant === 'updated' ? <p className="notice-success">Product variant details saved.</p> : null}
      {params.media === 'uploaded' ? <p className="notice-success">Product image uploaded.</p> : params.media === 'removed' ? <p className="notice-success">Product image removed.</p> : null}
      {params.cleanup ? <p className="notice-info">The new image is saved. An old image could not be deleted automatically and may need cleanup.</p> : null}
      {params.error === 'taxonomy_invalid' ? <p className="notice-error">Use a category up to 80 characters and up to 20 comma-separated tags, each up to 40 characters. Avoid symbols such as angle brackets.</p> : params.error === 'taxonomy_save' ? <p className="notice-error">The product was saved, but its category and tags could not be saved. Confirm the product-taxonomy migration has been applied before retrying.</p> : null}
      {params.error === 'media_invalid' ? <p className="notice-error">Choose a PNG, JPEG or WebP image up to 4 MB, with dimensions no larger than 4096 × 4096.</p> : params.error === 'media_upload' ? <p className="notice-error">The image could not be uploaded. Check the private media storage configuration.</p> : params.error === 'media_save' ? <p className="notice-error">The image uploaded but could not be attached to the product.</p> : params.error === 'variant_invalid' ? <p className="notice-error">Enter a valid variant name, price, opening stock and stock location.</p> : params.error === 'variant' ? <p className="notice-error">The variant could not be saved. Check SKU uniqueness, product and stock-location access.</p> : params.error === 'shipping_weight' ? <p className="notice-error">The product was saved, but its shipping weight could not be saved. Reopen the variant and try again.</p> : params.error === 'permission' ? <p className="notice-error">Your role does not permit catalogue changes.</p> : params.error ? <p className="notice-error">We could not save that product. Check the details and SKU uniqueness.</p> : null}
      <div className="content-columns content-columns-single">
        <section className="surface-card">
          <div className="section-heading"><div><h2>Your catalogue</h2><p className="muted">{catalogueLoadError ? 'Catalogue unavailable' : `${totalCount ?? 0} products`} · Page {currentPage} of {totalPages}</p></div></div>
          <form method="get" action="/products" className="catalogue-filter-form">
            <label>Search products<input type="search" name="query" defaultValue={searchTerm} maxLength={80} placeholder="Search by product name" /></label>
            <label>Category<input type="search" name="category" maxLength={80} defaultValue={categoryFilter} placeholder="Exact category" /></label>
            <label>Tag<input type="search" name="tag" maxLength={40} defaultValue={tagFilter} placeholder="Exact tag" /></label>
            <label>Status<select name="status" defaultValue={statusFilter}>
              <option value="all">All statuses</option><option value="draft">Draft</option><option value="active">Active</option><option value="archived">Archived</option>
            </select></label>
            <button className="secondary-button" type="submit">Apply filters</button>
            {searchTerm || statusFilter !== 'all' || categoryFilter || tagFilter ? <a className="table-action" href="/products">Clear</a> : null}
          </form>
          {catalogueLoadError ? null : productRows.length ? <div className="product-list">{productRows.map((product: ProductRow) => {
            const variant = product.commerce_product_variants?.[0];
            return <article className="product-row product-management-row" key={product.id}>
              {product.media_url ? <Image src={product.media_url} alt={product.title + " product image"} width={56} height={56} unoptimized className="product-media-thumbnail" /> : <div className="product-placeholder">◇</div>}
              <div className="product-details">
                <strong>{product.title}</strong>
                <small>{variant?.sku || 'No SKU'} · {variant ? formatMinorAmount(variant.price_minor, variant.currency) : 'No price'}</small>
                {product.commerce_product_variants?.length ? <div className="variant-summary">{product.commerce_product_variants.map((item: ProductVariant) => (
  <details className="product-edit-details" key={item.id}>
    <summary>{item.title} · {item.sku || 'No SKU'} · {formatMinorAmount(item.price_minor, item.currency)} · Cost {formatMinorAmount(item.cost_minor, item.currency)} · {Object.entries(item.option_values ?? {}).map(([name, value]) => `${name}: ${value}`).join(' / ') || 'No options'} · {item.shipping_weight_kg ? `${item.shipping_weight_kg} kg` : 'Shipping weight needed'}</summary>
    {canEditCatalogue ? <form action={updateProductVariantAction} className="stack-form product-edit-form">
      <input type="hidden" name="product_id" value={product.id} />
      <input type="hidden" name="variant_id" value={item.id} />
      <label>Variant name<input name="variant_title" defaultValue={item.title} required maxLength={120} /></label>
      <label>Option values (JSON)<textarea name="option_values" rows={2} maxLength={1200} defaultValue={JSON.stringify(item.option_values ?? {}, null, 2)} placeholder={'{"Colour":"Blue","Size":"Large"}'} /><small>Up to five option pairs, such as Colour, Size or Material.</small></label>
      <div className="form-row">
        <label>SKU<input name="variant_sku" defaultValue={item.sku ?? ''} maxLength={80} /></label>
        <label>Price ({item.currency})<input name="variant_price" inputMode="decimal" defaultValue={(Number(item.price_minor) / 100).toFixed(2)} required /></label>
        <label>Unit cost ({item.currency})<input name="variant_cost" inputMode="decimal" defaultValue={(Number(item.cost_minor) / 100).toFixed(2)} required /><small>Used by the automatic COGS posting on fulfilment.</small></label>
      </div>
      <label>Shipping weight (kg)<input name="shipping_weight_kg" type="number" min="0.001" max="1000" step="0.001" defaultValue={item.shipping_weight_kg ?? ''} placeholder="e.g. 0.75" /><small>Required for live courier rates. Use the packed item weight.</small></label>
      <button className="secondary-button" type="submit">Save variant</button>
    </form> : null}
  </details>
))}</div> : null}
                <p>{product.description || 'No description added.'}</p>
                <div className="variant-summary">
                  {product.category ? <span className="status-pill">{product.category}</span> : <small>Uncategorised</small>}
                  {(product.tags ?? []).map((tag) => <span className="status-pill" key={tag}>{tag}</span>)}
                </div>
                {canEditCatalogue ? <details className="product-edit-details">
                  <summary>Edit product</summary>
                  {variant ? <form action={updateProductAction} className="stack-form product-edit-form">
                    <input type="hidden" name="product_id" value={product.id} />
                    <input type="hidden" name="variant_id" value={variant.id} />
                    <label>Product name<input name="title" defaultValue={product.title} required maxLength={200} /></label>
                    <label>Description<textarea name="description" defaultValue={product.description ?? ''} rows={2} maxLength={5000} /></label>
                    {categoryOptions.length ? <label>Category<select name="category_id" defaultValue={product.category_id ?? ''}><option value="">No structured category</option>{categoryOptions.filter((item) => item.is_active).map((item) => <option key={item.id} value={item.id}>{'— '.repeat(item.depth)}{item.name}</option>)}</select></label> : <label>Category<input name="category" defaultValue={product.category ?? ''} maxLength={80} placeholder="e.g. Home & Living" /></label>}
                    <label>Tags (comma-separated)<input name="tags" defaultValue={(product.tags ?? []).join(', ')} maxLength={1000} placeholder="e.g. new arrival, sale, handmade" /></label>
                    <div className="form-row">
                      <label>SKU<input name="sku" defaultValue={variant.sku ?? ''} maxLength={80} /></label>
                      <label>Price ({workspace.default_currency})<input name="price" inputMode="decimal" defaultValue={(Number(variant.price_minor) / 100).toFixed(2)} required /></label>
                      <label>Unit cost ({workspace.default_currency})<input name="cost" inputMode="decimal" defaultValue={(Number(variant.cost_minor) / 100).toFixed(2)} required /><small>Used to calculate cost of goods sold and gross profit.</small></label>
                    </div>
                    <label>Shipping weight (kg)<input name="shipping_weight_kg" type="number" min="0.001" max="1000" step="0.001" defaultValue={variant.shipping_weight_kg ?? ''} placeholder="e.g. 0.75" /><small>Required for live courier rates. Use the packed item weight.</small></label>
                    <label>Catalogue status<select name="status" defaultValue={product.status}><option value="draft">Draft</option><option value="active">Active</option><option value="archived">Archived</option></select></label>
                    <button className="secondary-button" type="submit">Save product</button>
                  </form> : <p className="fine-print">This product has no default variant to edit.</p>}
                </details> : null}
                {canEditCatalogue ? <details className="product-edit-details">
                  <summary>Add variant</summary>
                  <form action={createProductVariantAction} className="stack-form product-edit-form">
                    <input type="hidden" name="product_id" value={product.id} />
                    <label>Variant name<input name="variant_title" required maxLength={120} placeholder="e.g. Blue / Large" /></label>
                    <label>Option values (JSON)<textarea name="option_values" rows={2} maxLength={1200} defaultValue="{}" placeholder={'{"Colour":"Blue","Size":"Large"}'} /><small>Up to five option pairs, such as Colour, Size or Material.</small></label>
                    <div className="form-row">
                      <label>SKU<input name="variant_sku" maxLength={80} placeholder="Optional unique stock code" /></label>
                      <label>Price ({workspace.default_currency})<input name="variant_price" inputMode="decimal" required placeholder="e.g. 12500.00" /></label>
                      <label>Unit cost ({workspace.default_currency})<input name="variant_cost" inputMode="decimal" required placeholder="Unit acquisition cost" /><small>Used for COGS and gross-profit reporting.</small></label>
                    </div>
                    <label>Shipping weight (kg)<input name="shipping_weight_kg" type="number" min="0.001" max="1000" step="0.001" placeholder="e.g. 0.75" /><small>Required for live courier rates. Use the packed item weight.</small></label>
                    <div className="form-row">
                      <label>Opening stock<input name="initial_stock" type="number" min="0" step="1" defaultValue="0" required /></label>
                      <label>Stock location<select name="location_id" required>{(locations.data ?? []).map((location: { id: string; name: string }) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
                    </div>
                    <button className="secondary-button" type="submit">Add variant</button>
                  </form>
                </details> : null}
                {canEditCatalogue ? <div className="product-media-actions">
                  <form action={uploadProductMediaAction} className="product-media-form">
                    <input type="hidden" name="product_id" value={product.id} />
                    <label>Product image<input name="image" type="file" accept="image/png,image/jpeg,image/webp" required /></label>
                    <button className="secondary-button" type="submit">{product.media_object_path ? 'Replace image' : 'Upload image'}</button>
                  </form>
                  {product.media_object_path ? <form action={removeProductMediaAction}>
                    <input type="hidden" name="product_id" value={product.id} />
                    <button className="table-action" type="submit">Remove image</button>
                  </form> : null}
                </div> : null}
              </div>
              <span className={`status-pill status-${product.status}`}>{product.status}</span>
            </article>;
          })}</div> : <div className="empty-state"><span className="empty-icon">◇</span><strong>{searchTerm || statusFilter !== 'all' ? 'No matching products' : 'Your catalogue is waiting'}</strong><p>{searchTerm || statusFilter !== 'all' ? 'Try another search or clear the filters.' : 'Add a product to start tracking its price and stock.'}</p></div>}
          {totalPages > 1 ? <nav className="catalogue-pagination" aria-label="Product pages">
            {currentPage > 1 ? <a className="secondary-button" href={pageHref(currentPage - 1)}>Previous</a> : <span />}
            <span>Page {currentPage} of {totalPages}</span>
            {currentPage < totalPages ? <a className="secondary-button" href={pageHref(currentPage + 1)}>Next</a> : <span />}
          </nav> : null}
        </section>
        {!canEditCatalogue ? <p className="notice-info">Your role has read-only catalogue access. Owners, admins and managers can create or edit products.</p> : null}
      </div>
    </>
  );
}
