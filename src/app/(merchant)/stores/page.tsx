import { createStoreAction, updateStorePublicationAction } from '@/app/actions/merchant';
import { getMerchantContext } from '@/lib/merchant';
import { canManageStores } from '@/lib/merchant-permissions';

type Props = { searchParams: Promise<{ error?: string; created?: string; published?: string }> };
type StoreRow = { id: string; name: string; slug: string; status: string; created_at: string };
type ChannelRow = { id: string; kind: string; display_name: string; status: string };

export default async function StoresPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  const canEditStores = canManageStores(role);
  const [stores, channels] = await Promise.all([
    supabase.from('commerce_stores').select('id,name,slug,status,created_at').eq('workspace_id', workspace.id).order('created_at'),
    supabase.from('commerce_sales_channels').select('id,kind,display_name,status').eq('workspace_id', workspace.id).order('created_at')
  ]);

  return (
    <>
      <div className="page-heading"><div><p className="eyebrow">SELLING CHANNELS</p><h1>Stores & channels</h1><p className="muted">Organise online storefronts, social orders, WhatsApp and in-person sales.</p></div></div>
      {params.created ? <p className="notice-success">Store created.</p> : null}
      {params.error === 'publish' ? <p className="notice-error">Add an active product with available stock before publishing.</p> : null}
      {params.error === 'unpublish' ? <p className="notice-error">The store could not be unpublished. Please retry.</p> : null}
      {params.error === 'permission' ? <p className="notice-error">Only owners and admins can create stores or change publication status.</p> : null}
      {params.error === 'save' || params.error === 'invalid' ? <p className="notice-error">That store name or address could not be saved.</p> : null}
      {params.published === '1' ? <p className="notice-success">Your storefront is live.</p> : null}
      {params.published === '0' ? <p className="notice-success">Your storefront is unpublished.</p> : null}
      <div className="content-columns">
        <section className="surface-card"><div className="section-heading"><div><h2>Your stores</h2><p className="muted">A workspace can run more than one store.</p></div></div>
          {stores.data?.length ? <div className="product-list">{stores.data.map((store: StoreRow) => <article className="product-row store-row" key={store.id}>
            <div className="product-placeholder">⌂</div>
            <div className="product-details">
              <strong>{store.name}</strong>
              <small>/{store.slug}</small>
              {store.status === 'active' ? <a className="storefront-link" href={'/s/' + workspace.slug + '/' + store.slug} target="_blank" rel="noreferrer">Open storefront ↗</a> : null}
            </div>
            <span className={`status-pill status-${store.status}`}>{store.status}</span>
            {canEditStores ? <form action={updateStorePublicationAction} className="inline-action">
              <input type="hidden" name="store_id" value={store.id} />
              <input type="hidden" name="publish" value={store.status !== 'active' ? 'true' : 'false'} />
              <button className="table-action" type="submit">{store.status === 'active' ? 'Unpublish' : 'Publish'}</button>
            </form> : <span className="fine-print">Read-only</span>}
          </article>)}</div> : <div className="empty-state"><strong>No stores</strong><p>Your main draft store is created during onboarding.</p></div>}
          <div className="section-heading spacer-heading"><div><h2>Sales channels</h2><p className="muted">Ways of receiving customer orders.</p></div></div>
          <div className="quick-links">{(channels.data ?? []).map((channel: ChannelRow) => <div className="quick-link-static" key={channel.id}><span>{channel.kind === 'whatsapp' ? '◉' : channel.kind === 'pos' ? '▣' : channel.kind === 'social' ? '◎' : '⌂'}</span><div><strong>{channel.display_name}</strong><small>{channel.kind.replaceAll('_',' ')}</small></div><b className="status-text">{channel.status}</b></div>)}</div>
        </section>
        {canEditStores ? <section className="surface-card form-card"><div className="section-heading"><div><h2>Create a store</h2><p className="muted">Add another brand, branch or storefront.</p></div></div>
          <form action={createStoreAction} className="stack-form"><label>Store name<input name="name" minLength={2} maxLength={120} required placeholder="e.g. Ikeja Outlet" /></label><label>Store address<input name="slug" pattern="[a-zA-Z0-9 -]+" required placeholder="e.g. ikeja-outlet" /></label><button className="primary-button" type="submit">Create store</button></form>
          <p className="fine-print">Publish a store after adding an active product with stock. Public addresses follow /s/workspace-address/store-address. WhatsApp and social orders remain available for manual capture while API integrations are being connected.</p>
        </section> : <p className="notice-info">Only owners and admins can create stores or change publication status.</p>}
      </div>
    </>
  );
}
