import { redirect } from 'next/navigation';
import {
  importDropshipListingAction,
  publishDropshipListingAction,
  saveDropshipProfileAction,
  setDropshipListingStatusAction,
  updateDropshipFulfilmentAction
} from '@/app/actions/merchant';
import { getMerchantContext } from '@/lib/merchant';
import { formatMinorAmount } from '@/lib/money';
import { NIGERIAN_STATES } from '@/lib/nigeria-states';

type Props = {
  searchParams: Promise<{
    error?: string;
    profile?: string;
    listing?: string;
    imported?: string;
    fulfilment?: string;
  }>;
};

type SupplierProfile = {
  public_name: string;
  state: string;
  city: string;
  dispatch_days_min: number;
  dispatch_days_max: number;
  public_notes: string | null;
  enabled: boolean;
};

type ProductVariant = {
  id: string;
  title: string;
  sku: string | null;
  price_minor: number;
  currency: string;
};

type ProductRow = {
  id: string;
  title: string;
  status: string;
  commerce_product_variants?: ProductVariant[];
};

type LocationRow = { id: string; name: string };

type ListingRow = {
  id: string;
  product_id: string;
  variant_id: string;
  location_id: string;
  wholesale_price_minor: number;
  status: string;
};

type ImportRow = {
  id: string;
  listing_id: string;
  reseller_product_id: string;
  reseller_variant_id: string;
  wholesale_unit_price_minor: number;
  currency: string;
  imported_at: string;
};

type CatalogOffer = {
  listing_id: string;
  supplier_business_id: string;
  supplier_name: string;
  state: string;
  city: string;
  dispatch_days_min: number;
  dispatch_days_max: number;
  supplier_notes: string | null;
  product_title: string;
  description: string | null;
  variant_title: string;
  wholesale_price_minor: number;
  currency: string;
  available_quantity: number;
};

type FulfilmentRow = {
  id: string;
  shipment_id: string | null;
  order_id: string;
  order_number: string;
  product_title: string;
  quantity: number;
  wholesale_unit_price_minor: number;
  currency: string;
  status: string;
  carrier: string | null;
  tracking_reference: string | null;
  supplier_note: string | null;
  created_at: string;
};

type AddressRow = {
  order_id: string;
  recipient_name: string;
  phone: string;
  address_line1: string;
  address_line2: string | null;
  city: string;
  region: string;
};

function nextSupplierAction(status: string) {
  if (status === 'awaiting_supplier') return { status: 'accepted', label: 'Accept order' };
  if (status === 'accepted') return { status: 'packed', label: 'Mark packed' };
  return null;
}

export default async function DropshippingPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role, businessId } = await getMerchantContext();
  if (role === 'cashier') redirect('/pos');
  const canManage = ['owner', 'admin', 'manager'].includes(role);

  const [
    profileResult,
    listingResult,
    productResult,
    locationResult,
    importResult,
    catalogueResult,
    supplierTaskResult,
    resellerTaskResult
  ] = await Promise.all([
    supabase.from('commerce_dropship_profiles').select('public_name,state,city,dispatch_days_min,dispatch_days_max,public_notes,enabled').eq('workspace_id', workspace.id).maybeSingle(),
    supabase.from('commerce_dropship_listings').select('id,product_id,variant_id,location_id,wholesale_price_minor,status').eq('supplier_workspace_id', workspace.id).order('created_at', { ascending: false }),
    supabase.from('commerce_products').select('id,title,status,commerce_product_variants(id,title,sku,price_minor,currency)').eq('workspace_id', workspace.id).eq('status', 'active').order('created_at', { ascending: false }).limit(100),
    supabase.from('commerce_inventory_locations').select('id,name').eq('workspace_id', workspace.id).order('created_at'),
    supabase.from('commerce_dropship_imports').select('id,listing_id,reseller_product_id,reseller_variant_id,wholesale_unit_price_minor,currency,imported_at').eq('reseller_workspace_id', workspace.id).order('imported_at', { ascending: false }),
    supabase.rpc('get_commerce_dropship_catalog', { p_search: null, p_state: null }),
    supabase.from('commerce_dropship_fulfilments').select('id,shipment_id,order_id,order_number,product_title,quantity,wholesale_unit_price_minor,currency,status,carrier,tracking_reference,supplier_note,created_at').eq('supplier_workspace_id', workspace.id).order('created_at', { ascending: false }).limit(50),
    supabase.from('commerce_dropship_fulfilments').select('id,order_id,order_number,product_title,quantity,wholesale_unit_price_minor,currency,status,carrier,tracking_reference,supplier_note,created_at').eq('reseller_workspace_id', workspace.id).order('created_at', { ascending: false }).limit(50)
  ]);

  const schemaReady = !profileResult.error && !listingResult.error && !importResult.error && !catalogueResult.error;
  if (!schemaReady) {
    return (
      <>
        <div className="page-heading">
          <div>
            <p className="eyebrow">SUPPLIER NETWORK</p>
            <h1>Dropshipping</h1>
            <p className="muted">Source products from Nigerian suppliers and sell them through your own store.</p>
          </div>
        </div>
        <section className="surface-card dropship-activation">
          <span className="dropship-kicker">RELEASE ACTIVATION</span>
          <h2>The dropshipping module is in this release candidate.</h2>
          <p>The supplier catalogue and fulfilment database migration has not yet been applied to the shared Commerce database. No supplier, product, or customer data has been changed.</p>
          <p className="fine-print">The module will become available after the isolated database migration and two-account acceptance tests pass, followed by an approved database release.</p>
        </section>
      </>
    );
  }

  const profile = (profileResult.data ?? null) as SupplierProfile | null;
  const products = (productResult.data ?? []) as unknown as ProductRow[];
  const locations = (locationResult.data ?? []) as LocationRow[];
  const listings = (listingResult.data ?? []) as ListingRow[];
  const imports = (importResult.data ?? []) as ImportRow[];
  const offers = (Array.isArray(catalogueResult.data) ? catalogueResult.data : []) as CatalogOffer[];
  const supplierTasks = (supplierTaskResult.data ?? []) as FulfilmentRow[];
  const resellerTasks = (resellerTaskResult.data ?? []) as FulfilmentRow[];
  const shipmentIds = [...new Set(supplierTasks.map((task) => task.shipment_id).filter((id): id is string => Boolean(id)))];
  const supplierShipmentsResult = shipmentIds.length
    ? await supabase.from('commerce_shipments')
        .select('id,status,courier_name,tracking_reference,tracking_url')
        .in('id', shipmentIds)
    : { data: [] };
  const supplierShipments = new Map((supplierShipmentsResult.data ?? []).map((shipment) => [shipment.id, shipment]));
  const productById = new Map(products.map((product) => [product.id, product]));
  const addressesByOrder = new Map<string, AddressRow>();

  const supplierOrderIds = supplierTasks.map((task) => task.order_id);
  if (supplierOrderIds.length > 0) {
    const addressResult = await supabase
      .from('commerce_order_addresses')
      .select('order_id,recipient_name,phone,address_line1,address_line2,city,region')
      .in('order_id', supplierOrderIds);
    for (const address of (addressResult.data ?? []) as AddressRow[]) {
      addressesByOrder.set(address.order_id, address);
    }
  }

  const importedListingIds = new Set(imports.map((item) => item.listing_id));
  const externalOffers = offers.filter((offer) =>
    (!businessId || offer.supplier_business_id !== businessId)
    && !importedListingIds.has(offer.listing_id)
  );

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">SUPPLIER NETWORK · NIGERIA</p>
          <h1>Dropshipping</h1>
          <p className="muted">Sell products without holding stock. Import from a supplier, set your margin, and let the supplier dispatch.</p>
        </div>
        <span className={profile?.enabled ? 'dropship-live-pill' : 'dropship-draft-pill'}>
          <span /> {profile?.enabled ? 'Supplier profile live' : 'Reseller mode ready'}
        </span>
      </div>

      {params.error === 'permission' ? <p className="notice-error">Your role cannot change supplier settings or dropship products.</p> : null}
      {params.error === 'profile_invalid' || params.error === 'profile' ? <p className="notice-error">The supplier profile could not be saved. Check the business name, Nigerian state, city and dispatch range.</p> : null}
      {params.error === 'listing_invalid' || params.error === 'listing' ? <p className="notice-error">The supplier listing could not be saved. Confirm the product has available NGN stock and a valid wholesale price.</p> : null}
      {params.error === 'import_invalid' || params.error === 'import' ? <p className="notice-error">That supplier offer could not be imported. It may be out of stock or the retail price may be too low.</p> : null}
      {params.error === 'already_imported' ? <p className="notice-info">You already have this supplier offer in your catalogue.</p> : null}
      {params.error === 'fulfilment_invalid' || params.error === 'fulfilment' ? <p className="notice-error">The supplier fulfilment update could not be saved. Check the order and task state.</p> : null}
      {params.profile === 'saved' ? <p className="notice-success">Supplier profile saved.</p> : null}
      {params.listing === 'published' ? <p className="notice-success">Your product is now in the supplier catalogue.</p> : null}
      {params.listing === 'updated' ? <p className="notice-success">Supplier listing status updated.</p> : null}
      {params.imported ? <p className="notice-success">Product imported into your catalogue. Set the retail price on the product page at any time.</p> : null}
      {params.fulfilment === 'updated' ? <p className="notice-success">Supplier fulfilment status updated.</p> : null}
      {params.fulfilment === 'waiting' ? <p className="notice-success">Marked packed. Courier booking will start when the order payment is verified and every item from this supplier is packed.</p> : null}
      {params.fulfilment === 'booking' ? <p className="notice-success">All supplier items are packed and payment is verified. Courier booking has been queued.</p> : null}

      <section className="dropship-intro-grid">
        <article className="dropship-intro-card dropship-intro-primary">
          <span className="dropship-step">01 · RESELLER</span>
          <h2>Choose a supplier product</h2>
          <p>Browse wholesale offers from other Nigerian businesses. Import a product and choose the retail price customers will see in your store.</p>
        </article>
        <article className="dropship-intro-card">
          <span className="dropship-step">02 · CUSTOMER</span>
          <h2>Customer orders from you</h2>
          <p>Your storefront collects the order and payment in naira. The order appears in your seller workspace.</p>
        </article>
        <article className="dropship-intro-card">
          <span className="dropship-step">03 · SUPPLIER</span>
          <h2>Supplier dispatches</h2>
          <p>The supplier receives the assigned delivery details, packs the item, adds tracking, and confirms delivery.</p>
        </article>
      </section>

      <div className="dropship-main-grid">
        <section className="surface-card">
          <div className="section-heading">
            <div>
              <p className="eyebrow">BECOME A SUPPLIER</p>
              <h2>Your supplier profile</h2>
              <p className="muted">Publish your products for other Nigerian stores to resell.</p>
            </div>
          </div>
          {canManage ? (
            <form action={saveDropshipProfileAction} className="dropship-form">
              <label>Supplier display name
                <input name="public_name" required minLength={2} maxLength={120} defaultValue={profile?.public_name ?? workspace.name} placeholder="e.g. Abuja Wholesale Hub" />
              </label>
              <div className="dropship-form-row">
                <label>State
                  <select name="state" defaultValue={profile?.state ?? 'FCT'} required>
                    {NIGERIAN_STATES.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                  </select>
                </label>
                <label>City
                  <input name="city" required minLength={2} maxLength={80} defaultValue={profile?.city ?? ''} placeholder="e.g. Abuja" />
                </label>
              </div>
              <div className="dropship-form-row">
                <label>Dispatch from (days)
                  <input name="dispatch_days_min" type="number" min="0" max="60" defaultValue={profile?.dispatch_days_min ?? 1} required />
                </label>
                <label>Up to (days)
                  <input name="dispatch_days_max" type="number" min="0" max="90" defaultValue={profile?.dispatch_days_max ?? 3} required />
                </label>
              </div>
              <label>Public supplier note
                <textarea name="public_notes" maxLength={1000} rows={3} defaultValue={profile?.public_notes ?? ''} placeholder="What should resellers know about stock, dispatch or delivery coverage?" />
              </label>
              <label className="dropship-check">
                <input type="checkbox" name="enabled" defaultChecked={profile?.enabled ?? false} />
                <span>Show my supplier profile and active listings in the public supplier catalogue.</span>
              </label>
              <button className="primary-button" type="submit">Save supplier profile</button>
            </form>
          ) : <p className="notice-info">Only owners, admins and managers can edit the supplier profile.</p>}
        </section>

        <section className="surface-card">
          <div className="section-heading">
            <div>
              <p className="eyebrow">PUBLISH WHOLESALE STOCK</p>
              <h2>List one of your products</h2>
              <p className="muted">Set the cost resellers pay you per unit.</p>
            </div>
          </div>
          {canManage ? (
            <form action={publishDropshipListingAction} className="dropship-form">
              <label>Product and variant
                <select name="product_variant" required defaultValue="">
                  <option value="" disabled>Select product / variant</option>
                  {products.flatMap((product) => (product.commerce_product_variants ?? [])
                    .filter((variant) => variant.currency === 'NGN')
                    .map((variant) => (
                      <option value={product.id + '|' + variant.id} key={variant.id}>
                        {product.title} · {variant.title}
                      </option>
                    )))}
                </select>
              </label>
              <label>Supplier stock location
                <select name="location_id" required defaultValue={locations[0]?.id ?? ''}>
                  {locations.map((location) => <option value={location.id} key={location.id}>{location.name}</option>)}
                </select>
              </label>
              <label>Wholesale price (₦)
                <input name="wholesale_price" type="number" min="0.01" step="0.01" required placeholder="e.g. 12500" />
              </label>
              <p className="fine-print">Only active products with available NGN stock can be listed. Supplier inventory remains the source of truth.</p>
              <button className="primary-button" type="submit" disabled={!profile?.enabled || products.length === 0 || locations.length === 0}>Publish supplier offer</button>
              {!profile?.enabled ? <p className="notice-info">Save and enable your supplier profile first.</p> : null}
            </form>
          ) : <p className="notice-info">Only owners, admins and managers can publish supplier products.</p>}
        </section>
      </div>

      <section className="surface-card dropship-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">YOUR WHOLESALE CATALOGUE</p>
            <h2>Products you supply</h2>
            <p className="muted">{listings.length} supplier listing{listings.length === 1 ? '' : 's'} · Stock is shared with every reseller.</p>
          </div>
        </div>
        {listings.length ? (
          <div className="dropship-list">
            {listings.map((listing) => {
              const product = productById.get(listing.product_id);
              const variant = product?.commerce_product_variants?.find((item) => item.id === listing.variant_id);
              return (
                <article className="dropship-row" key={listing.id}>
                  <div className="dropship-product-mark">↗</div>
                  <div className="dropship-row-main">
                    <strong>{product?.title ?? 'Supplier product'}</strong>
                    <small>{variant?.title ?? 'Product variant'} {variant?.sku ? '· ' + variant.sku : ''}</small>
                    <small>{formatMinorAmount(listing.wholesale_price_minor, 'NGN')} wholesale · {listing.status}</small>
                  </div>
                  <form action={setDropshipListingStatusAction}>
                    <input type="hidden" name="listing_id" value={listing.id} />
                    <input type="hidden" name="status" value={listing.status === 'active' ? 'paused' : 'active'} />
                    <button className="table-action" type="submit">{listing.status === 'active' ? 'Pause listing' : 'Activate listing'}</button>
                  </form>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="empty-state dropship-empty">
            <strong>No wholesale products listed</strong>
            <p>Enable your supplier profile, then publish an active product with available stock.</p>
          </div>
        )}
      </section>

      <section className="surface-card dropship-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">SOURCE PRODUCTS FOR YOUR STORE</p>
            <h2>Nigerian supplier marketplace</h2>
            <p className="muted">Import an offer, choose your retail price and keep the difference as your gross margin before delivery and payment costs.</p>
          </div>
        </div>
        {externalOffers.length ? (
          <div className="dropship-offer-grid">
            {externalOffers.map((offer) => (
              <article className="dropship-offer-card" key={offer.listing_id}>
                <div className="dropship-offer-top">
                  <span className="dropship-origin">{offer.state} · {offer.city}</span>
                  <span className="dropship-stock">{offer.available_quantity} available</span>
                </div>
                <h3>{offer.product_title}</h3>
                <p className="dropship-variant">{offer.variant_title}</p>
                {offer.description ? <p className="dropship-description">{offer.description}</p> : null}
                <div className="dropship-supplier">
                  <span className="dropship-supplier-avatar">{offer.supplier_name.slice(0, 1).toUpperCase()}</span>
                  <span><strong>{offer.supplier_name}</strong><small>Business {offer.supplier_business_id} · Dispatch {offer.dispatch_days_min}–{offer.dispatch_days_max} days</small></span>
                </div>
                <div className="dropship-price-line">
                  <span>Supplier cost</span>
                  <strong>{formatMinorAmount(offer.wholesale_price_minor, offer.currency)}</strong>
                </div>
                {offer.supplier_notes ? <p className="dropship-description">{offer.supplier_notes}</p> : null}
                {canManage ? (
                  <form action={importDropshipListingAction} className="dropship-import-form">
                    <input type="hidden" name="listing_id" value={offer.listing_id} />
                    <label>Retail price (₦)
                      <input name="retail_price" type="number" min={((offer.wholesale_price_minor + 1) / 100).toFixed(2)} step="0.01" required placeholder="Set your selling price" />
                    </label>
                    <label>Inventory location
                      <select name="location_id" required defaultValue={locations[0]?.id ?? ''}>
                        {locations.map((location) => <option value={location.id} key={location.id}>{location.name}</option>)}
                      </select>
                    </label>
                    <button className="primary-button" type="submit" disabled={locations.length === 0}>Import into my store</button>
                    <small>Your product price remains yours. Supplier stock is reserved when your customer pays.</small>
                  </form>
                ) : <p className="fine-print">Only owners, admins and managers can import offers.</p>}
              </article>
            ))}
          </div>
        ) : (
          <div className="empty-state dropship-empty">
            <strong>No supplier offers available yet</strong>
            <p>When Nigerian suppliers publish active offers, they will appear here. You can still set up your own supplier profile above.</p>
          </div>
        )}
      </section>

      <div className="dropship-main-grid">
        <section className="surface-card">
          <div className="section-heading">
            <div>
              <p className="eyebrow">YOUR IMPORTED PRODUCTS</p>
              <h2>Products you resell</h2>
              <p className="muted">{imports.length} imported supplier product{imports.length === 1 ? '' : 's'} in your catalogue.</p>
            </div>
          </div>
          {imports.length ? (
            <div className="dropship-list">
              {imports.map((item) => {
                const product = productById.get(item.reseller_product_id);
                return (
                  <article className="dropship-row" key={item.id}>
                    <div className="dropship-product-mark">↓</div>
                    <div className="dropship-row-main">
                      <strong>{product?.title ?? 'Imported product'}</strong>
                      <small>Supplier cost {formatMinorAmount(item.wholesale_unit_price_minor, item.currency)}</small>
                    </div>
                    <a className="table-action" href="/products">Edit retail price</a>
                  </article>
                );
              })}
            </div>
          ) : <div className="empty-state dropship-empty"><strong>You have not imported any products</strong><p>Choose an offer from the supplier marketplace and set your margin.</p></div>}
        </section>

        <section className="surface-card">
          <div className="section-heading">
            <div>
              <p className="eyebrow">SELLER VIEW</p>
              <h2>Orders using suppliers</h2>
              <p className="muted">Track the supplier&apos;s progress on orders placed in your store.</p>
            </div>
          </div>
          {resellerTasks.length ? (
            <div className="dropship-list">
              {resellerTasks.map((task) => (
                <article className="dropship-task-row" key={task.id}>
                  <div className="dropship-task-heading">
                    <strong>{task.order_number}</strong>
                    <span className={'status-pill status-' + task.status}>{task.status.replaceAll('_', ' ')}</span>
                  </div>
                  <p>{task.product_title} · {task.quantity} unit{task.quantity === 1 ? '' : 's'}</p>
                  {task.carrier || task.tracking_reference ? <small>{task.carrier ?? 'Carrier'} · {task.tracking_reference ?? 'Tracking pending'}</small> : <small>Waiting for supplier update.</small>}
                </article>
              ))}
            </div>
          ) : <div className="empty-state dropship-empty"><strong>No supplier orders yet</strong><p>When a customer orders an imported product, the fulfilment status will appear here.</p></div>}
        </section>
      </div>

      <section className="surface-card dropship-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">SUPPLIER FULFILMENT</p>
            <h2>Orders to dispatch</h2>
            <p className="muted">Accept paid orders and mark parcels packed. Commerce books the courier from your supplier dispatch address and syncs tracking automatically.</p>
          </div>
        </div>
        {supplierTasks.length ? (
          <div className="dropship-fulfilment-list">
            {supplierTasks.map((task) => {
              const action = nextSupplierAction(task.status);
              const address = addressesByOrder.get(task.order_id);
              return (
                <article className="dropship-fulfilment-card" key={task.id}>
                  <div className="dropship-task-heading">
                    <div><strong>{task.order_number}</strong><small>{task.product_title} · {task.quantity} unit{task.quantity === 1 ? '' : 's'}</small></div>
                    <span className={'status-pill status-' + task.status}>{task.status.replaceAll('_', ' ')}</span>
                  </div>
                  <div className="dropship-fulfilment-details">
                    <span>Wholesale total</span>
                    <strong>{formatMinorAmount(task.wholesale_unit_price_minor * task.quantity, task.currency)}</strong>
                  </div>
                  {address ? (
                    <div className="dropship-address">
                      <strong>Ship to</strong>
                      <span>{address.recipient_name} · {address.phone}</span>
                      <span>{address.address_line1}{address.address_line2 ? ', ' + address.address_line2 : ''}, {address.city}, {address.region}</span>
                    </div>
                  ) : (
                    <p className="notice-info">{task.status === 'awaiting_payment' ? 'Buyer delivery details become visible after payment is confirmed.' : 'Delivery address is not available yet. Check the order with the reseller.'}</p>
                  )}
                  {(() => {
                    const shipment = task.shipment_id ? supplierShipments.get(task.shipment_id) : null;
                    if (shipment) {
                      return <div className="dropship-tracking">
                        <strong>{shipment.courier_name ?? 'Courier booking'}</strong>
                        <span className={'status-pill status-' + shipment.status}>{shipment.status.replaceAll('_', ' ')}</span>
                        {shipment.tracking_reference ? <small>Tracking: {shipment.tracking_reference}</small> : null}
                        {shipment.tracking_url ? <a href={shipment.tracking_url} target="_blank" rel="noreferrer">Track parcel</a> : null}
                      </div>;
                    }
                    if (task.carrier || task.tracking_reference) {
                      return <p className="fine-print">Legacy manual tracking: {task.carrier ?? 'Carrier'} · {task.tracking_reference ?? 'Reference pending'}</p>;
                    }
                    return null;
                  })()}
                  {task.status === 'packed' && !task.shipment_id
                    ? <p className="notice-info">Packed. Courier booking will start automatically once payment is verified and all supplier line items are ready.</p>
                    : null}
                  {action && canManage ? (
                    <form action={updateDropshipFulfilmentAction} className="dropship-update-form">
                      <input type="hidden" name="fulfilment_id" value={task.id} />
                      <input type="hidden" name="status" value={action.status} />
                      <label>Note to reseller (optional)<input name="supplier_note" maxLength={1000} defaultValue={task.supplier_note ?? ''} placeholder="Add a fulfilment update" /></label>
                      <button className="primary-button" type="submit">{action.label}</button>
                    </form>
                  ) : null}
                </article>
              );
            })}
          </div>
        ) : <div className="empty-state dropship-empty"><strong>No supplier fulfilment tasks</strong><p>Paid orders for your listed products will arrive here.</p></div>}
      </section>
    </>
  );
}
