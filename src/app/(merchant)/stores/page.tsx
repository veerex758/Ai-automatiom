import { redirect } from 'next/navigation';
import Link from 'next/link';
import { createStoreAction, updateStoreIdentityAction } from '@/app/actions/stores';
import { saveShippingOriginAction, saveStoreDeliveryRateAction, updateStorePublicationAction } from '@/app/actions/merchant';
import { formatMinorAmount } from '@/lib/money';
import { NIGERIAN_STATES } from '@/lib/nigeria-states';
import { getMerchantContext } from '@/lib/merchant';
import { canManageStores } from '@/lib/merchant-permissions';

type Props = { searchParams: Promise<{ error?: string; created?: string; updated?: string; published?: string; delivery?: string; shipping?: string }> };
type StoreRow = { id: string; name: string; slug: string; status: string; created_at: string };
type ChannelRow = { id: string; kind: string; display_name: string; status: string };
type DeliveryRateRow = { id: string; store_id: string; state: string; delivery_fee_minor: number; estimated_days_min: number; estimated_days_max: number; is_active: boolean };
type ShippingOriginRow = {
  id: string;
  store_id: string | null;
  contact_name: string;
  phone: string;
  email: string;
  address_line1: string;
  address_line2: string | null;
  city: string;
  region: string;
  postal_code: string | null;
  package_category_id: number;
  package_length_cm: number;
  package_width_cm: number;
  package_height_cm: number;
  provider_address_code: number | null;
};

function ShippingOriginForm({
  storeId,
  heading,
  origin
}: {
  storeId: string | null;
  heading: string;
  origin?: ShippingOriginRow;
}) {
  return (
    <article className="store-delivery-card">
      <div className="section-heading">
        <div><h3>{heading}</h3><p className="muted">Nigerian dispatch details and default parcel size.</p></div>
        <span className={origin?.provider_address_code ? 'status-text' : 'fine-print'}>
          {origin?.provider_address_code ? 'Courier address validated' : 'Address not yet validated'}
        </span>
      </div>
      <form action={saveShippingOriginAction} className="stack-form store-delivery-form">
        <input type="hidden" name="store_id" value={storeId ?? ''} />
        <label>Pickup contact name<input name="contact_name" required minLength={2} maxLength={120} defaultValue={origin?.contact_name ?? ''} placeholder="Person handing parcels to the courier" /></label>
        <div className="form-row">
          <label>Pickup phone<input name="phone" type="tel" required minLength={7} maxLength={40} defaultValue={origin?.phone ?? ''} placeholder="+234 801 234 5678" /></label>
          <label>Contact email<input name="email" type="email" required maxLength={254} defaultValue={origin?.email ?? ''} placeholder="dispatch@example.com" /></label>
        </div>
        <label>Street / warehouse address<input name="address_line1" required minLength={5} maxLength={180} defaultValue={origin?.address_line1 ?? ''} placeholder="House number, street and building" /></label>
        <label>Landmark or unit (optional)<input name="address_line2" maxLength={120} defaultValue={origin?.address_line2 ?? ''} placeholder="Nearby landmark or unit" /></label>
        <div className="form-row">
          <label>City / LGA<input name="city" required minLength={2} maxLength={80} defaultValue={origin?.city ?? ''} placeholder="City or local government area" /></label>
          <label>State
            <select name="region" required defaultValue={origin?.region ?? 'LAGOS'}>
              {NIGERIAN_STATES.map(([code, label]) => <option value={code} key={code}>{label}</option>)}
            </select>
          </label>
        </div>
        <label>Postal code (optional)<input name="postal_code" maxLength={16} defaultValue={origin?.postal_code ?? ''} /></label>
        <div className="section-heading"><div><h3>Default package</h3><p className="muted">Use parcel dimensions in centimetres. Product weights are configured on each variant.</p></div></div>
        <label>Shipbubble package category ID<input name="package_category_id" type="number" min="1" step="1" required defaultValue={origin?.package_category_id ?? ''} placeholder="Provider category ID" /></label>
        <div className="form-row">
          <label>Length (cm)<input name="package_length_cm" type="number" min="1" max="300" step="0.1" required defaultValue={origin?.package_length_cm ?? 25} /></label>
          <label>Width (cm)<input name="package_width_cm" type="number" min="1" max="300" step="0.1" required defaultValue={origin?.package_width_cm ?? 20} /></label>
          <label>Height (cm)<input name="package_height_cm" type="number" min="1" max="300" step="0.1" required defaultValue={origin?.package_height_cm ?? 10} /></label>
        </div>
        <p className="fine-print">The courier will validate this address the first time a live quote is requested. Make sure this is the actual dispatch point.</p>
        <button className="secondary-button" type="submit">Save dispatch settings</button>
      </form>
    </article>
  );
}

export default async function StoresPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (role === 'cashier') redirect('/pos');
  const canEditStores = canManageStores(role);
  const canManageDeliveryRates = ['owner', 'admin', 'manager'].includes(role);
  const [stores, channels, deliveryRatesResult, originsResult] = await Promise.all([
    supabase.from('commerce_stores').select('id,name,slug,status,created_at').eq('workspace_id', workspace.id).order('created_at'),
    supabase.from('commerce_sales_channels').select('id,kind,display_name,status').eq('workspace_id', workspace.id).order('created_at'),
    supabase.from('commerce_store_delivery_rates').select('id,store_id,state,delivery_fee_minor,estimated_days_min,estimated_days_max,is_active').eq('workspace_id', workspace.id).order('state'),
    supabase.from('commerce_shipping_origins').select('id,store_id,contact_name,phone,email,address_line1,address_line2,city,region,postal_code,package_category_id,package_length_cm,package_width_cm,package_height_cm,provider_address_code').eq('workspace_id', workspace.id)
  ]);
  const deliveryRates = (deliveryRatesResult.data ?? []) as DeliveryRateRow[];
  const shippingOrigins = (originsResult.data ?? []) as ShippingOriginRow[];
  const defaultShippingOrigin = shippingOrigins.find((origin) => origin.store_id === null);

  return (
    <>
      <div className="page-heading"><div><p className="eyebrow">SELLING CHANNELS</p><h1>Stores & channels</h1><p className="muted">Organise online storefronts, social orders, WhatsApp and in-person sales.</p></div><Link className="secondary-button" href="/marketing">Marketing & customer growth</Link></div>
      {params.created ? <p className="notice-success">Store created. Choose <strong>Customise store</strong> on its row to continue setup.</p> : null}
      {params.updated === '1' ? <p className="notice-success">Store details updated. Your catalogue and saved designs are unchanged.</p> : null}
      {params.error === 'identity_invalid' ? <p className="notice-error">Enter a valid store name and URL slug. Use letters, numbers and hyphens.</p> : null}
      {params.error === 'identity_conflict' ? <p className="notice-error">That store URL is already in use in this workspace. Choose another slug.</p> : null}
      {params.error === 'identity_save' ? <p className="notice-error">Store details could not be updated. Please retry.</p> : null}
      {params.error === 'publish' ? <p className="notice-error">Add an active product with available stock before publishing.</p> : null}
      {params.error === 'unpublish' ? <p className="notice-error">The store could not be unpublished. Please retry.</p> : null}
      {params.error === 'permission' ? <p className="notice-error">Only owners and admins can create stores or change publication status.</p> : null}
      {params.error === 'store_limit' ? <p className="notice-error">Your current Commerce plan has reached its store allowance. Change your plan before creating another store.</p> : null}
      {params.error === 'subscription_restricted' ? <p className="notice-error">This workspace subscription is restricted. Reactivate billing before adding stores.</p> : null}
      {params.error === 'duplicate' ? <p className="notice-error">That store URL is already in use in this workspace. Choose another slug.</p> : null}
      {params.error === 'save' || params.error === 'invalid' ? <p className="notice-error">That store name or address could not be saved.</p> : null}
      {params.published === '1' ? <p className="notice-success">Your storefront is live.</p> : null}
      {params.published === '0' ? <p className="notice-success">Your storefront is unpublished.</p> : null}
      {params.delivery === 'saved' ? <p className="notice-success">Delivery zone saved. Customer checkout will now calculate this fee automatically.</p> : null}
      {params.shipping === 'saved' ? <p className="notice-success">Dispatch address and package defaults saved. Courier address validation happens when the first live quote is requested.</p> : null}
      {params.error === 'shipping_permission' ? <p className="notice-error">Only workspace owners, admins and managers can change dispatch settings.</p> : null}
      {params.error === 'shipping_invalid' || params.error === 'shipping_save' ? <p className="notice-error">Dispatch details could not be saved. Check the contact, Nigerian address and package dimensions.</p> : null}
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
              {canEditStores ? <div className="store-row-actions">
                <Link className="table-action" href={'/store-builder?store=' + encodeURIComponent(store.slug)}>Customise store</Link>
                <details className="store-row-edit">
                  <summary className="table-action">Edit details</summary>
                  <form action={updateStoreIdentityAction} className="stack-form">
                    <input type="hidden" name="store_id" value={store.id} />
                    <label>Store name<input name="name" required minLength={2} maxLength={120} defaultValue={store.name} /></label>
                    <label>Store URL slug<input name="slug" required minLength={1} maxLength={80} pattern="[a-zA-Z0-9]+(-[a-zA-Z0-9]+)*" defaultValue={store.slug} /><small>Used in your storefront address. Changing it updates the default store URL.</small></label>
                    <button className="secondary-button" type="submit">Save store details</button>
                  </form>
                </details>
              </div> : null}
            </div>
            <span className={`status-pill status-${store.status}`}>{store.status}</span>
            {canEditStores ? <form action={updateStorePublicationAction} className="inline-action">
              <input type="hidden" name="store_id" value={store.id} />
              <input type="hidden" name="publish" value={store.status !== 'active' ? 'true' : 'false'} />
              <button className="table-action" type="submit">{store.status === 'active' ? 'Pause storefront' : 'Activate storefront'}</button>
            </form> : <span className="fine-print">Read-only</span>}
          </article>)}</div> : <div className="empty-state"><strong>No stores</strong><p>Your main draft store is created during onboarding.</p></div>}
          <div className="section-heading spacer-heading"><div><h2>Sales channels</h2><p className="muted">Ways of receiving customer orders.</p></div></div>
          <div className="quick-links">{(channels.data ?? []).map((channel: ChannelRow) => <div className="quick-link-static" key={channel.id}><span>{channel.kind === 'whatsapp' ? '◉' : channel.kind === 'pos' ? '▣' : channel.kind === 'social' ? '◎' : '⌂'}</span><div><strong>{channel.display_name}</strong><small>{channel.kind.replaceAll('_',' ')}</small></div><b className="status-text">{channel.status}</b></div>)}</div>
        </section>
        {canEditStores ? <section className="surface-card form-card"><div className="section-heading"><div><h2>Create a store</h2><p className="muted">Add another brand, branch or storefront.</p></div></div>
          <form action={createStoreAction} className="stack-form"><label>Store name<input name="name" minLength={2} maxLength={120} required placeholder="e.g. Ikeja Outlet" /></label><label>Store URL slug<input name="slug" pattern="[a-zA-Z0-9]+(-[a-zA-Z0-9]+)*" required placeholder="e.g. ikeja-outlet" /></label><button className="primary-button" type="submit">Create store</button></form>
          <p className="fine-print">Create a store to open its Store Builder immediately. Add an active product with available stock, activate the storefront, then publish its saved design from Store Builder. Default addresses follow /s/workspace-address/store-address.</p>
        </section> : <p className="notice-info">Only owners and admins can create stores or change publication status.</p>}
      </div>

      <details className="surface-card form-card store-delivery-settings store-settings-disclosure">
        <summary>
          <span className="store-settings-summary-copy">
            <strong>Pickup addresses & package settings</strong>
            <small>Set where couriers collect parcels from.</small>
          </span>
          <span className="store-settings-summary-action">Configure <span aria-hidden="true">⌄</span></span>
        </summary>
        <div className="store-settings-disclosure-body">
          <p className="muted">Dropshipping suppliers use the workspace default address. Ordinary store orders can use a store-specific pickup address or the workspace default.</p>
        {canManageDeliveryRates ? <div className="store-delivery-grid">
          <ShippingOriginForm storeId={null} heading="Workspace default / supplier warehouse" origin={defaultShippingOrigin} />
          {(stores.data ?? []).map((store: StoreRow) => (
            <ShippingOriginForm
              key={store.id}
              storeId={store.id}
              heading={store.name + ' pickup address'}
              origin={shippingOrigins.find((origin) => origin.store_id === store.id)}
            />
          ))}
        </div> : <p className="notice-info">Only workspace owners, admins and managers can edit pickup addresses and package defaults.</p>}
        </div>
      </details>

      <details className="surface-card form-card store-delivery-settings store-settings-disclosure">
        <summary>
          <span className="store-settings-summary-copy">
            <strong>Nigerian delivery zones</strong>
            <small>Configure delivery fees and estimated arrival times by state.</small>
          </span>
          <span className="store-settings-summary-action">Configure <span aria-hidden="true">⌄</span></span>
        </summary>
        <div className="store-settings-disclosure-body">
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
        </div>
      </details>
    </>
  );
}
