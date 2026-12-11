import { createStoreAction } from '@/app/actions/merchant';
import { getMerchantContext } from '@/lib/merchant';

type Props = { searchParams: Promise<{ error?: string; created?: string }> };
type StoreRow = { id: string; name: string; slug: string; status: string; created_at: string };
type ChannelRow = { id: string; kind: string; display_name: string; status: string };
type StoreRow = { id: string; name: string; slug: string; status: string; created_at: string };
type ChannelRow = { id: string; kind: string; display_name: string; status: string };

export default async function StoresPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace } = await getMerchantContext();
  const [stores, channels] = await Promise.all([
    supabase.from('commerce_stores').select('id,name,slug,status,created_at').eq('workspace_id', workspace.id).order('created_at'),
    supabase.from('commerce_sales_channels').select('id,kind,display_name,status').eq('workspace_id', workspace.id).order('created_at')
  ]);

  return (
    <>
      <div className="page-heading"><div><p className="eyebrow">SELLING CHANNELS</p><h1>Stores & channels</h1><p className="muted">Organise online storefronts, social orders, WhatsApp and in-person sales.</p></div></div>
      {params.created ? <p className="notice-success">Store created.</p> : null}
      {params.error ? <p className="notice-error">That store name or address could not be saved.</p> : null}
      <div className="content-columns">
        <section className="surface-card"><div className="section-heading"><div><h2>Your stores</h2><p className="muted">A workspace can run more than one store.</p></div></div>
          {stores.data?.length ? <div className="product-list">{stores.data.map((store: StoreRow) => <article className="product-row" key={store.id}><div className="product-placeholder">⌂</div><div className="product-details"><strong>{store.name}</strong><small>/{store.slug}</small></div><span className={`status-pill status-${store.status}`}>{store.status}</span></article>)}</div> : <div className="empty-state"><strong>No stores</strong><p>Your main draft store is created during onboarding.</p></div>}
          <div className="section-heading spacer-heading"><div><h2>Sales channels</h2><p className="muted">Ways of receiving customer orders.</p></div></div>
          <div className="quick-links">{(channels.data ?? []).map((channel: ChannelRow) => <div className="quick-link-static" key={channel.id}><span>{channel.kind === 'whatsapp' ? '◉' : channel.kind === 'pos' ? '▣' : channel.kind === 'social' ? '◎' : '⌂'}</span><div><strong>{channel.display_name}</strong><small>{channel.kind.replaceAll('_',' ')}</small></div><b className="status-text">{channel.status}</b></div>)}</div>
        </section>
        <section className="surface-card form-card"><div className="section-heading"><div><h2>Create a store</h2><p className="muted">Add another brand, branch or storefront.</p></div></div>
          <form action={createStoreAction} className="stack-form"><label>Store name<input name="name" minLength={2} maxLength={120} required placeholder="e.g. Ikeja Outlet" /></label><label>Store address<input name="slug" pattern="[a-zA-Z0-9 -]+" required placeholder="e.g. ikeja-outlet" /></label><button className="primary-button" type="submit">Create store</button></form>
          <p className="fine-print">WhatsApp and social integrations begin as manual order capture. API automation can be connected after business verification and channel credentials are configured.</p>
        </section>
      </div>
    </>
  );
}
