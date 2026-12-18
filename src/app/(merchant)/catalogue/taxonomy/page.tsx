import Link from 'next/link';
import { redirect } from 'next/navigation';
import {
  createProductCategoryAction,
  updateProductCategoryAction,
  createProductCollectionAction,
  updateProductCollectionAction,
  setProductCollectionMembershipAction
} from '@/app/actions/merchant';
import { getMerchantContext } from '@/lib/merchant';
import { canManageCatalogue } from '@/lib/merchant-permissions';

type SearchParams = Promise<{ error?: string; category?: string; collection?: string; membership?: string }>;
type Category = {
  id: string;
  parent_id: string | null;
  name: string;
  slug: string;
  description: string | null;
  sort_order: number;
  is_active: boolean;
};
type Product = { id: string; title: string; status: string; category_id: string | null; category: string | null };
type Collection = { id: string; name: string; slug: string; description: string | null; is_published: boolean; sort_order: number };
type Membership = { collection_id: string; product_id: string; sort_order: number };

function depthOf(category: Category, byId: Map<string, Category>): number {
  let depth = 0;
  let current: Category | undefined = category;
  const seen = new Set<string>();
  while (current?.parent_id && !seen.has(current.id)) {
    seen.add(current.id);
    depth += 1;
    current = byId.get(current.parent_id);
  }
  return Math.min(depth, 5);
}

export default async function CatalogueTaxonomyPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageCatalogue(role)) redirect('/products');

  const [categoryResult, collectionResult, productResult, membershipResult] = await Promise.all([
    supabase.from('commerce_product_categories')
      .select('id,parent_id,name,slug,description,sort_order,is_active')
      .eq('workspace_id', workspace.id)
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true })
      .limit(500),
    supabase.from('commerce_product_collections')
      .select('id,name,slug,description,is_published,sort_order')
      .eq('workspace_id', workspace.id)
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true })
      .limit(100),
    supabase.from('commerce_products')
      .select('id,title,status,category_id,category')
      .eq('workspace_id', workspace.id)
      .order('title', { ascending: true })
      .limit(1000),
    supabase.from('commerce_product_collection_products')
      .select('collection_id,product_id,sort_order')
      .eq('workspace_id', workspace.id)
      .limit(5000)
  ]);

  const categories = (categoryResult.data ?? []) as Category[];
  const collections = (collectionResult.data ?? []) as Collection[];
  const products = (productResult.data ?? []) as Product[];
  const memberships = (membershipResult.data ?? []) as Membership[];
  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const productById = new Map(products.map((product) => [product.id, product]));
  const membershipsByCollection = new Map<string, Membership[]>();
  for (const membership of memberships) {
    const current = membershipsByCollection.get(membership.collection_id) ?? [];
    current.push(membership);
    membershipsByCollection.set(membership.collection_id, current);
  }
  const dataError = categoryResult.error || collectionResult.error || productResult.error || membershipResult.error;

  return (
    <>
      <div className="page-heading">
        <div><p className="eyebrow">CATALOGUE STRUCTURE</p><h1>Categories & collections</h1><p className="muted">Organise products into a reusable hierarchy and curated groups for seasonal, campaign and storefront merchandising.</p></div>
        <Link className="secondary-button" href="/products">Back to products</Link>
      </div>
      {params.category === 'created' ? <p className="notice-success">Category created.</p> : params.category === 'updated' ? <p className="notice-success">Category updated.</p> : null}
      {params.collection === 'created' ? <p className="notice-success">Collection created.</p> : params.collection === 'updated' ? <p className="notice-success">Collection updated.</p> : null}
      {params.membership === 'updated' ? <p className="notice-success">Collection membership updated.</p> : null}
      {params.error ? <p className="notice-error">{params.error === 'permission' ? 'Your role cannot manage catalogue taxonomy.' : params.error === 'category_invalid' ? 'Check the category name, slug, parent and sort order.' : params.error === 'category_save' ? 'The category could not be saved. Check for duplicate sibling names or slugs, invalid parent links, and the migration status.' : params.error === 'collection_invalid' ? 'Check the collection name, slug, description and sort order.' : params.error === 'collection_save' ? 'The collection could not be saved. Its slug may already be in use.' : params.error === 'membership_invalid' ? 'Choose a valid collection, product and sort order.' : params.error === 'membership_save' ? 'The product could not be added to or removed from the collection.' : 'The catalogue structure action could not be completed.'}</p> : null}
      {dataError ? <p className="notice-info">Some taxonomy data could not be loaded. Confirm that the category-tree and collection migration has been applied.</p> : null}

      <div className="taxonomy-layout">
        <section className="surface-card taxonomy-create-panel">
          <div className="section-heading"><div><h2>Create category</h2><p className="muted">Up to five levels. Each child must belong to the same workspace.</p></div></div>
          <form action={createProductCategoryAction} className="stack-form">
            <label>Category name<input name="name" required minLength={1} maxLength={80} placeholder="e.g. Running shoes" /></label>
            <label>URL slug (optional)<input name="slug" maxLength={80} placeholder="running-shoes" /><small>Generated from the name when left blank.</small></label>
            <label>Parent category<select name="parent_id" defaultValue=""><option value="">Top-level category</option>{categories.filter((category) => category.is_active).map((category) => <option value={category.id} key={category.id}>{'— '.repeat(depthOf(category, categoryById))}{category.name}</option>)}</select></label>
            <label>Description (optional)<textarea name="description" rows={2} maxLength={500} placeholder="What belongs in this category?" /></label>
            <label>Sort order<input name="sort_order" type="number" defaultValue="0" min="-100000" max="100000" step="1" /></label>
            <button className="primary-button" type="submit">Create category</button>
          </form>
        </section>

        <section className="surface-card taxonomy-list-panel">
          <div className="section-heading"><div><h2>Category tree</h2><p className="muted">{categories.length} categories · Category links remain workspace-scoped.</p></div></div>
          {categories.length ? <div className="taxonomy-category-list">{categories.map((category) => {
            const depth = depthOf(category, categoryById);
            return <details className="taxonomy-category-item" key={category.id}>
              <summary>
                <span className="taxonomy-depth" style={{ marginLeft: `${depth * 16}px` }}>{depth ? '↳ ' : ''}{category.name}</span>
                <span className={category.is_active ? 'status-pill status-active' : 'status-pill status-archived'}>{category.is_active ? 'Active' : 'Inactive'}</span>
                <small>/{category.slug}</small>
              </summary>
              <form action={updateProductCategoryAction} className="taxonomy-edit-form">
                <input type="hidden" name="category_id" value={category.id} />
                <label>Name<input name="name" defaultValue={category.name} required maxLength={80} /></label>
                <label>Slug<input name="slug" defaultValue={category.slug} required maxLength={80} /></label>
                <label>Parent category<select name="parent_id" defaultValue={category.parent_id ?? ''}>
                  <option value="">Top-level category</option>
                  {categories.filter((candidate) => candidate.id !== category.id && candidate.is_active).map((candidate) => <option value={candidate.id} key={candidate.id}>{'— '.repeat(depthOf(candidate, categoryById))}{candidate.name}</option>)}
                </select></label>
                <label>Description<textarea name="description" defaultValue={category.description ?? ''} rows={2} maxLength={500} /></label>
                <label>Sort order<input name="sort_order" type="number" defaultValue={category.sort_order} min="-100000" max="100000" step="1" /></label>
                <label className="taxonomy-checkbox"><input name="is_active" type="checkbox" defaultChecked={category.is_active} /> Active</label>
                <button className="secondary-button" type="submit">Save category</button>
              </form>
            </details>;
          })}</div> : <div className="empty-state"><strong>No categories yet</strong><p>Create a top-level category and add child categories as your catalogue grows.</p></div>}
          <p className="fine-print">Categories cannot be moved across workspaces, cannot contain cycles, and cannot be deactivated while active child categories or products still use them. Reassign products before archiving a category.</p>
        </section>
      </div>

      <section className="surface-card taxonomy-collections-section">
        <div className="section-heading"><div><h2>Product collections</h2><p className="muted">Curated groups for campaigns, featured products, seasonal pages and merchandising.</p></div></div>
        <form action={createProductCollectionAction} className="taxonomy-collection-create-form">
          <label>Collection name<input name="name" required minLength={2} maxLength={100} placeholder="e.g. Back to school" /></label>
          <label>URL slug (optional)<input name="slug" maxLength={80} placeholder="back-to-school" /></label>
          <label>Description<input name="description" maxLength={1000} placeholder="A short description" /></label>
          <label>Sort order<input name="sort_order" type="number" defaultValue="0" min="-100000" max="100000" /></label>
          <label className="taxonomy-checkbox"><input name="is_published" type="checkbox" /> Published</label>
          <button className="primary-button" type="submit">Create collection</button>
        </form>
        {collections.length ? <div className="taxonomy-collection-grid">{collections.map((collection) => {
          const collectionProducts = membershipsByCollection.get(collection.id) ?? [];
          return <article className="taxonomy-collection-card" key={collection.id}>
            <div className="taxonomy-collection-heading"><div><strong>{collection.name}</strong><small>/{collection.slug} · {collectionProducts.length} products</small></div><span className={collection.is_published ? 'status-pill status-active' : 'status-pill status-draft'}>{collection.is_published ? 'Published' : 'Draft'}</span></div>
            {collection.description ? <p>{collection.description}</p> : null}
            <details className="taxonomy-collection-settings">
              <summary>Collection settings</summary>
              <form action={updateProductCollectionAction} className="taxonomy-edit-form">
                <input type="hidden" name="collection_id" value={collection.id} />
                <label>Name<input name="name" defaultValue={collection.name} required minLength={2} maxLength={100} /></label>
                <label>Slug<input name="slug" defaultValue={collection.slug} required maxLength={80} /></label>
                <label>Description<textarea name="description" defaultValue={collection.description ?? ''} rows={2} maxLength={1000} /></label>
                <label>Sort order<input name="sort_order" type="number" defaultValue={collection.sort_order} min="-100000" max="100000" /></label>
                <label className="taxonomy-checkbox"><input name="is_published" type="checkbox" defaultChecked={collection.is_published} /> Published to the customer storefront</label>
                <button className="secondary-button" type="submit">Save collection</button>
              </form>
            </details>
            {collectionProducts.length ? <div className="taxonomy-collection-products">{collectionProducts.map((membership) => {
              const product = productById.get(membership.product_id);
              return <div className="taxonomy-collection-product" key={membership.product_id}>
                <span>{product?.title ?? 'Unavailable product'}</span>
                <form action={setProductCollectionMembershipAction}>
                  <input type="hidden" name="collection_id" value={collection.id} />
                  <input type="hidden" name="product_id" value={membership.product_id} />
                  <input type="hidden" name="is_member" value="false" />
                  <button type="submit" className="table-action">Remove</button>
                </form>
              </div>;
            })}</div> : <p className="fine-print">No products have been added to this collection.</p>}
            <form action={setProductCollectionMembershipAction} className="taxonomy-add-product-form">
              <input type="hidden" name="collection_id" value={collection.id} />
              <input type="hidden" name="is_member" value="true" />
              <label>Add product<select name="product_id" required defaultValue=""><option value="" disabled>Choose a product</option>{products.filter((product) => !collectionProducts.some((membership) => membership.product_id === product.id)).map((product) => <option key={product.id} value={product.id}>{product.title} · {product.status}</option>)}</select></label>
              <button className="secondary-button" type="submit" disabled={products.length === collectionProducts.length}>Add</button>
            </form>
          </article>;
        })}</div> : <div className="empty-state"><strong>No collections yet</strong><p>Create collections such as New arrivals, Best sellers, Back to school or Seasonal offers.</p></div>}
      </section>
      <p className="fine-print">Product and category writes are role-checked in database functions. Collections and category membership are workspace-scoped; customer-facing collection publication still needs to be connected to the public storefront renderer.</p>
    </>
  );
}
