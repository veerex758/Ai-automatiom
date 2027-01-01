import Link from 'next/link';
import StoreBuilderEditor from './store-builder-editor';
import { getMerchantContext } from '@/lib/merchant';
import { canManageStores } from '@/lib/merchant-permissions';
import { getStorefrontDraftTheme, getStorefrontThemeConcurrencyState, getStorefrontThemeRevisions, hasStorefrontThemeDraft } from '@/lib/storefront-theme';
import { formatMinorAmount } from '@/lib/money';
import { createCommerceAdminClient } from '@/lib/supabase/admin';

type Props = { searchParams: Promise<{ store?: string; created?: string; saved?: string; published?: string; restored?: string; rolled_back?: string; error?: string }> };
type StoreRow = { id: string; name: string; slug: string; status: string };
type ProductRow = {
  id: string;
  status: 'active' | 'draft';
  title: string;
  description: string | null;
  category: string | null;
  tags: string[] | null;
  media_object_path: string | null;
  commerce_product_variants?: { id: string; title: string; option_values: Record<string, string> | null; price_minor: number; currency: string }[];
};

export default async function StoreBuilderPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageStores(role)) {
    return <div className="surface-card"><h1>Store Builder</h1><p className="muted">Only workspace owners and admins can change storefront design.</p></div>;
  }

  const { data: storeData } = await supabase
    .from('commerce_stores')
    .select('id,name,slug,status')
    .eq('workspace_id', workspace.id)
    .order('created_at', { ascending: true });
  const stores = (storeData ?? []) as StoreRow[];
  const store = stores.find((item) => item.slug === params.store) ?? stores[0];

  if (!store) {
    return (
      <>
        <div className="page-heading"><div><p className="eyebrow">ONLINE STORE</p><h1>Store Builder</h1><p className="muted">Create a store before designing your storefront.</p></div></div>
        <section className="surface-card empty-state"><strong>No store yet</strong><p>Your first store is created during onboarding.</p><Link className="primary-button" href="/stores">Go to stores & channels</Link></section>
      </>
    );
  }

  const commerceAdmin = createCommerceAdminClient();
  const [channelResult, productResult, publicationResult, domainResult, locationResult] = await Promise.all([
    commerceAdmin.from('commerce_sales_channels').select('settings').eq('workspace_id', workspace.id).eq('kind', 'online_store').maybeSingle(),
    supabase.from('commerce_products')
      .select('id,status,title,description,category,tags,media_object_path,commerce_product_variants(id,title,option_values,price_minor,currency)')
      .eq('workspace_id', workspace.id)
      .or('status.eq.active,and(status.eq.draft,store_builder_store_id.eq.' + store.id + ')')
      .order('created_at', { ascending: false })
      .limit(6),
    supabase.from('commerce_storefront_publications')
      .select('id,revision_id,environment,publication_status,deployment_status,published_at,revision_name,change_summary,is_rollback,rollback_from_publication_id,published_by')
      .eq('workspace_id', workspace.id)
      .eq('store_id', store.id)
      .order('published_at', { ascending: false })
      .limit(20),
    supabase.from('commerce_store_domains')
      .select('domain')
      .eq('workspace_id', workspace.id)
      .eq('store_id', store.id)
      .eq('status', 'active')
      .eq('vercel_verified', true)
      .eq('dns_verified', true)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from('commerce_inventory_locations')
      .select('id,name')
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: true })
  ]);

  const theme = getStorefrontDraftTheme(channelResult.data?.settings, store.id);
  const hasDraft = hasStorefrontThemeDraft(channelResult.data?.settings, store.id);
  const revisions = getStorefrontThemeRevisions(channelResult.data?.settings, store.id);
  const storefrontState = getStorefrontThemeConcurrencyState(channelResult.data?.settings, store.id);
  const products = ((productResult.data ?? []) as ProductRow[]).map((product) => ({
    id: product.id,
    status: product.status,
    title: product.title,
    description: product.description,
    category: product.category,
    tags: product.tags ?? [],
    variants: (product.commerce_product_variants ?? []).map((variant) => ({
      id: variant.id,
      title: variant.title,
      price: formatMinorAmount(variant.price_minor, variant.currency),
      optionValues: variant.option_values ?? {}
    })),
    imageUrl: product.media_object_path ? '/api/merchant/storefront-product-media/' + store.id + '/' + product.id : null
  }));

  return (
    <>
      {params.created === '1' ? <p className="notice-success">Store created. Your Store Builder is ready: customise the design and save it as a private draft.</p> : null}
      {params.error === 'permission' ? <p className="notice-error">Only workspace owners and admins can save storefront designs.</p> : null}
      {params.error === 'invalid' || params.error === 'save' ? <p className="notice-error">The design could not be saved. Check the headline and supporting text, then try again.</p> : null}
      {params.error === 'store_draft' ? <p className="notice-error">Activate this store from Stores & channels before publishing its design.</p> : null}
      {params.error === 'no_draft' ? <p className="notice-error">Save a design draft before publishing it.</p> : null}
      {params.error === 'publish' ? <p className="notice-error">The storefront design could not be published. Your current published design is unchanged.</p> : null}
      {params.error === 'hero_image_required' ? <p className="notice-error">Upload your own hero image in Homepage settings before publishing. Commerce template photography is not available for merchant storefronts.</p> : null}
      {params.error === 'hero_image_check' ? <p className="notice-error">Commerce could not verify your uploaded images. Check storefront media storage and try again; the live storefront was not changed.</p> : null}
      {params.error === 'media_invalid' ? <p className="notice-error">One or more images are missing or do not belong to this store. Re-upload those images in this store before publishing; the live storefront was not changed.</p> : null}
      {params.error === 'revision' ? <p className="notice-error">That design version is no longer available.</p> : null}
      {params.error === 'conflict' ? <p className="notice-error">This storefront changed in another editor. Reload the latest version before continuing; the published design has not been changed.</p> : null}
      {params.error === 'rollback' ? <p className="notice-error">The published theme could not be rolled back. The current live design was left unchanged.</p> : null}
      {params.restored === '1' ? <p className="notice-success">Version restored to a new draft. Review it and publish when ready.</p> : null}
      {store.status !== 'active' ? <p className="notice-info"><strong>This storefront is still private.</strong> You can customise and save its design now. To make it customer-facing, add an active product with available stock, activate the storefront in <Link href="/stores">Stores &amp; channels</Link>, then return here and publish the design. <Link href="/products">Manage products</Link>.</p> : null}
      {params.rolled_back === '1' ? <p className="notice-success">The selected previous version is now live. Your private draft was preserved.</p> : null}
      <form className="store-builder-store-switcher" action="/store-builder" method="get">
        <label>Store to customise
          <select name="store" defaultValue={store.slug}>
            {stores.map((item) => <option value={item.slug} key={item.id}>{item.name}</option>)}
          </select>
        </label>
        <button className="secondary-button" type="submit">Open store</button>
      </form>
      <StoreBuilderEditor
        key={store.id}
        storeId={store.id}
        storeName={store.name}
        storeSlug={store.slug}
        workspaceSlug={workspace.slug}
        workspaceName={workspace.name}
        storeStatus={store.status}
        publishedStoreUrl={domainResult.data?.domain ? 'https://' + domainResult.data.domain : '/s/' + workspace.slug + '/' + store.slug}
        initialTheme={theme}
        initialStorefrontState={storefrontState}
        products={products}
        inventoryLocations={(locationResult.data ?? []).map((location) => ({ id: location.id, name: location.name }))}
        currency={workspace.default_currency}
        saved={params.saved === '1'}
        published={params.published === '1'}
        hasDraft={hasDraft}
        revisions={revisions}
        publications={(publicationResult.data ?? []).map((item) => ({
          id: item.id, revisionId: item.revision_id, environment: item.environment,
          publicationStatus: item.publication_status, deploymentStatus: item.deployment_status,
          publishedAt: item.published_at, revisionName: item.revision_name,
          changeSummary: Array.isArray(item.change_summary) ? item.change_summary.filter((part): part is string => typeof part === 'string') : [],
          isRollback: item.is_rollback, rollbackFromPublicationId: item.rollback_from_publication_id,
          publishedBy: item.published_by
        }))}
      />
    </>
  );
}
