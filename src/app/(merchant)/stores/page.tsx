import { createStoreAction, saveStoreDeliveryRateAction, updateStorePublicationAction } from '@/app/actions/merchant';
import { formatMinorAmount } from '@/lib/money';
import { NIGERIAN_STATES } from '@/lib/nigeria-states';
import { getMerchantContext } from '@/lib/merchant';
import { canManageStores } from '@/lib/merchant-permissions';

type Props = { searchParams: Promise<{ error?: string; created?: string; published?: string; delivery?: string }> };
type StoreRow = { id: string; name: string; slug: string; status: string; created_at: string };
type ChannelRow = { id: string; kind: string; display_name: string; status: string };
type DeliveryRateRow = { id: string; store_id: string; state: string; delivery_fee_minor: number; estimated_days_min: number; estimated_days_max: number; is_active: boolean };

export default async function StoresPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  const canEditStores = canManageStores(role);
  const canManageDeliveryRates = ['owner', 'admin', 'manager'].includes(role);
  const [stores, channels, deliveryRatesResult] = await Promise.all([
    supabase.from('commerce_stores').select('id,name,slug,status,created_at').eq('workspace_id', workspace.id).order('created_at'),
    supabase.from('commerce_sales_channels').select('id,kind,display_name,status').eq('workspace_id', workspace.id).order('created_at'),
    supabase.from('commerce_store_delivery_rates').select('id,store_id,state,delivery_fee_minor,estimated_days_min,estimated_days_max,is_active').eq('workspace_id', workspace.id).order('state')
  ]);
  const deliveryRates = (deliveryRatesResult.data ?? []) as DeliveryRateRow[];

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
      {params.delivery === 'saved' ? <p className="notice-success">Delivery zone saved. Customer checkout will now calculate this fee automatically.</p> : null}
      {params.error === 'delivery_permission' ? <p className="notice-error">Only workspace owners, admins and managers can configure delivery.</p> : null}
      {params.error === 'delivery_invalid' || params.error === 'delivery_save' ? <p className="notice-error">The delivery rate could not be saved. Check the state, fee and estimated delivery window.</p> : null}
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

      <section className="surface-card form-card store-delivery-settings">
        <div className="section-heading">
          <div><h2>Nigerian delivery zones</h2><p className="muted">Set the delivery charge and estimated arrival window for each state you serve. Checkout adds the selected fee to the order total.</p></div>
        </div>
        {stores.data?.length ? <div className="store-delivery-grid">
          {stores.data.map((store: StoreRow) => {
            const rates = deliveryRates.filter((rate) => rate.store_id === store.id);
            return <article className="store-delivery-card" key={store.id}>
              <div className="section-heading">
                <div><h3>{store.name}</h3><p className="muted">/{store.slug}</p></div>
                <span className="status-text">{rates.filter((rate) => rate.is_active).length} active zones</span>
              </div>
              <div className="quick-links">
                {rates.map((rate) => <div className="quick-link-static" key={rate.id}>
                  <span>⌖</span>
                  <div><strong>{NIGERIAN_STATES.find(([code]) => code === rate.state)?.[1] ?? rate.state}</strong>
                    <small>{formatMinorAmount(rate.delivery_fee_minor, workspace.default_currency)} · {rate.estimated_days_min}–{rate.estimated_days_max} days</small>
                  </div>
                  <b className={rate.is_active ? 'status-text' : 'fine-print'}>{rate.is_active ? 'Live' : 'Paused'}</b>
                </div>)}
                {!rates.length ? <p className="fine-print">No delivery zones yet. Add the states where this store can deliver.</p> : null}
              </div>
              {canManageDeliveryRates ? <form action={saveStoreDeliveryRateAction} className="stack-form store-delivery-form">
                <input type="hidden" name="store_id" value={store.id} />
                <label>State
                  <select name="state" defaultValue="LAGOS" required>
                    {NIGERIAN_STATES.map(([code,label]) => <option value={code} key={code}>{label}</option>)}
                  </select>
                </label>
                <div className="form-row">
                  <label>Delivery fee (₦)<input name="delivery_fee" inputMode="decimal" defaultValue="0.00" required placeholder="e.g. 2500" /></label>
                  <label>Availability<select name="is_active" defaultValue="true"><option value="true">Available</option><option value="false">Pause this state</option></select></label>
                </div>
                <div className="form-row">
                  <label>Minimum days<input name="estimated_days_min" type="number" min="0" max="90" defaultValue="1" required /></label>
                  <label>Maximum days<input name="estimated_days_max" type="number" min="0" max="90" defaultValue="3" required /></label>
                </div>
                <button className="secondary-button" type="submit">Save delivery zone</button>
              </form> : null}
            </article>;
          })}
        </div> : <div className="empty-state"><strong>Create a store first</strong><p>Delivery rates are configured per storefront.</p></div>}
      </section>
    </>
  );
}
