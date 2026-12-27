import { redirect } from 'next/navigation';
import { createPurchaseOrderFromReplenishmentAction } from '@/app/actions/business-operations';
import {
  adjustInventoryAction,
  createInventoryLocationAction,
  createInventoryTransferAction,
  dispatchInventoryTransferAction,
  receiveInventoryTransferAction,
  recordInventoryCountAction,
  saveInventoryReorderRuleAction
} from '@/app/actions/merchant';
import { getMerchantContext } from '@/lib/merchant';
import { canAdjustInventory, canTransferInventory, canCountInventory, canManageReplenishment } from '@/lib/merchant-permissions';

type Props = {
  searchParams: Promise<{
    error?: string;
    adjusted?: string;
    location?: string;
    transfer?: string;
    count?: string;
    reorder?: string;
    po?: string;
  }>;
};
type InventoryLevel = {
  id: string;
  variant_id: string;
  location_id: string;
  quantity_on_hand: number;
  quantity_reserved: number;
  updated_at: string;
  commerce_product_variants?: { sku: string | null; title: string }[] | null;
};
type InventoryLocation = { id: string; name: string };
type VariantProduct = { id: string; commerce_products?: { title: string }[] | null };
type TransferLine = { variant_id: string; quantity: number };
type TransferRow = {
  id: string;
  reference: string;
  status: string;
  source_location_id: string;
  destination_location_id: string;
  created_at: string;
  commerce_inventory_transfer_items?: TransferLine[] | null;
};
type CountLine = {
  variant_id: string;
  snapshot_on_hand: number;
  counted_on_hand: number;
  variance: number;
};
type CountRow = {
  id: string;
  reference: string;
  location_id: string;
  notes: string | null;
  created_at: string;
  commerce_inventory_count_lines?: CountLine[] | null;
};
type ReorderRule = {
  id: string;
  variant_id: string;
  location_id: string;
  reorder_point: number;
  target_quantity: number;
  lead_time_days: number;
  preferred_supplier_name: string | null;
  is_active: boolean;
};
type ReplenishmentSupplier = { id: string; display_name: string };
type ReplenishmentSuggestion = {
  rule_id: string;
  variant_id: string;
  product_title: string;
  variant_title: string;
  sku: string | null;
  location_id: string;
  location_name: string;
  quantity_on_hand: number;
  quantity_reserved: number;
  available_quantity: number;
  reorder_point: number;
  target_quantity: number;
  recommended_quantity: number;
  lead_time_days: number;
  preferred_supplier_name: string | null;
};

function locationName(locations: InventoryLocation[], id: string) {
  return locations.find((location) => location.id === id)?.name ?? 'Unknown location';
}

export default async function InventoryPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (role === 'cashier') redirect('/pos');
  const canAdjustStock = canAdjustInventory(role);
  const canTransferStock = canTransferInventory(role);
  const canCountStock = canCountInventory(role);
  const canReplenish = canManageReplenishment(role);

  const [levels, locations, transfersResult, countsResult, rulesResult, suggestionsResult, suppliersResult] = await Promise.all([
    supabase.from('commerce_inventory_levels')
      .select('id,variant_id,location_id,quantity_on_hand,quantity_reserved,updated_at,commerce_product_variants!inner(id,sku,title,product_id)')
      .eq('workspace_id', workspace.id)
      .order('updated_at', { ascending: false }),
    supabase.from('commerce_inventory_locations')
      .select('id,name')
      .eq('workspace_id', workspace.id)
      .order('created_at'),
    supabase.from('commerce_inventory_transfers')
      .select('id,reference,status,source_location_id,destination_location_id,created_at,commerce_inventory_transfer_items(quantity,variant_id)')
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false })
      .limit(20),
    supabase.from('commerce_inventory_counts')
      .select('id,reference,location_id,notes,created_at,commerce_inventory_count_lines(variant_id,snapshot_on_hand,counted_on_hand,variance)')
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false })
      .limit(10),
    supabase.from('commerce_inventory_reorder_rules')
      .select('id,variant_id,location_id,reorder_point,target_quantity,lead_time_days,preferred_supplier_name,is_active')
      .eq('workspace_id', workspace.id)
      .eq('is_active', true)
      .order('updated_at', { ascending: false }),
    supabase.rpc('get_commerce_inventory_replenishment', { p_workspace_id: workspace.id }),
    supabase.from('commerce_suppliers').select('id,display_name').eq('workspace_id', workspace.id).eq('status', 'active').order('display_name')
  ]);

  const inventoryLevels = (levels.data ?? []) as InventoryLevel[];
  const inventoryLocations = (locations.data ?? []) as InventoryLocation[];
  const transfers = (transfersResult.data ?? []) as unknown as TransferRow[];
  const counts = (countsResult.data ?? []) as unknown as CountRow[];
  const rules = (rulesResult.data ?? []) as ReorderRule[];
  const suggestions = (Array.isArray(suggestionsResult.data) ? suggestionsResult.data : []) as ReplenishmentSuggestion[];
  const replenishmentSuppliers = (suppliersResult.data ?? []) as ReplenishmentSupplier[];

  const variantIds = [...new Set(inventoryLevels.map((level) => level.variant_id))];
  const products = variantIds.length
    ? await supabase.from('commerce_product_variants')
        .select('id,product_id,commerce_products!inner(title)')
        .in('id', variantIds)
        .eq('workspace_id', workspace.id)
    : { data: [] };
  const productNames = new Map(
    (products.data ?? []).map((variant: VariantProduct) => [
      variant.id,
      variant.commerce_products?.[0]?.title ?? 'Product'
    ])
  );
  const variantOptions = [...new Map(inventoryLevels.map((level) => [
    level.variant_id,
    {
      id: level.variant_id,
      title: productNames.get(level.variant_id) ?? 'Product',
      sku: level.commerce_product_variants?.[0]?.sku ?? 'No SKU',
      variant: level.commerce_product_variants?.[0]?.title ?? 'Default'
    }
  ])).values()];

  const getVariantLabel = (id: string) => {
    const item = variantOptions.find((variant) => variant.id === id);
    return item ? item.title + ' · ' + item.sku : 'Product';
  };

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">STOCK CONTROL</p>
          <h1>Inventory & warehouses</h1>
          <p className="muted">Control stock by location, move stock between warehouses, reconcile counts and plan replenishment.</p>
        </div>
      </div>

      {params.adjusted ? <p className="notice-success">Stock adjustment saved.</p> : null}
      {params.location ? <p className="notice-success">Stock location created.</p> : null}
      {params.transfer === 'created' ? <p className="notice-success">Transfer draft created. Dispatch it when the stock leaves the source warehouse.</p> : null}
      {params.transfer === 'dispatched' ? <p className="notice-success">Transfer dispatched. Stock is now in transit.</p> : null}
      {params.transfer === 'received' ? <p className="notice-success">Transfer received. Destination stock has been updated.</p> : null}
      {params.count === 'reconciled' ? <p className="notice-success">Physical count reconciled and the stock adjustment was recorded.</p> : null}
      {params.reorder === 'saved' ? <p className="notice-success">Replenishment rule saved.</p> : null}
      {params.po === 'created' ? <p className="notice-success">Draft purchase order created from replenishment suggestions.</p> : null}
      {params.error === 'unit_cost_missing' ? <p className="notice-error">Set a unit acquisition cost on this product variant before creating a purchase order from its replenishment suggestion.</p> : null}
      {params.error === 'permission' ? <p className="notice-error">Your role does not permit inventory management.</p> : null}
      {params.error === 'transfer_invalid' || params.error === 'transfer' ? <p className="notice-error">The transfer could not be created. Check the locations, item and quantity.</p> : null}
      {params.error === 'transfer_dispatch' ? <p className="notice-error">The transfer could not be dispatched. It may have changed already or the source warehouse has insufficient available stock.</p> : null}
      {params.error === 'transfer_receive' ? <p className="notice-error">The transfer could not be received. Check its current status.</p> : null}
      {params.error === 'count_invalid' || params.error === 'count' ? <p className="notice-error">The stock count could not be reconciled. A count cannot reduce stock below quantities reserved for open orders.</p> : null}
      {params.error === 'reorder_invalid' || params.error === 'reorder' ? <p className="notice-error">The replenishment rule is invalid. Target quantity must be higher than the reorder point.</p> : null}
      {params.error === 'invalid' || params.error === 'adjust' || params.error === 'location' ? <p className="notice-error">The stock change could not be saved. Check the quantity, location and audit reason.</p> : null}

      <section className="surface-card">
        <div className="section-heading">
          <div><h2>Stock by warehouse</h2><p className="muted">Available stock is on-hand minus reserved stock. Reserved units are committed to open orders.</p></div>
        </div>
        {inventoryLevels.length ? (
          <div className="table-wrap inventory-stock-table-wrap">
            <table className="inventory-stock-table">
              <thead><tr><th>Product / SKU</th><th>Location</th><th>On hand</th><th>Reserved</th><th>Available</th></tr></thead>
              <tbody>
                {inventoryLevels.map((level) => (
                  <tr key={level.id} className="inventory-stock-row">
                    <td data-label="Product / SKU"><strong>{productNames.get(level.variant_id) ?? 'Product'}</strong><small>{level.commerce_product_variants?.[0]?.sku || 'No SKU'}</small></td>
                    <td data-label="Location">{locationName(inventoryLocations,level.location_id)}</td>
                    <td data-label="On hand">{level.quantity_on_hand}</td>
                    <td data-label="Reserved">{level.quantity_reserved}</td>
                    <td data-label="Available"><strong>{level.quantity_on_hand-level.quantity_reserved}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state"><span className="empty-icon">▦</span><strong>No stock tracked yet</strong><p>Create a product and set its opening stock.</p></div>
        )}
      </section>

      {canAdjustStock ? (
        <div className="content-columns">
          <details className="surface-card form-card inventory-tool-disclosure">
            <summary><span><strong>Adjust stock</strong><small>Corrections and receipts require an audit reason.</small></span><b>Open tool ⌄</b></summary><div className="inventory-tool-body">
            <form action={adjustInventoryAction} className="stack-form">
              <label>Product variant<select name="variant_id" required>{variantOptions.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.sku}</option>)}</select></label>
              <label>Location<select name="location_id" required>{inventoryLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
              <label>Quantity change<input name="delta" type="number" step="1" required placeholder="e.g. 12 or -2" /></label>
              <label>Reason<input name="reason" maxLength={240} required placeholder="e.g. Damaged stock or supplier receipt" /></label>
              <button className="primary-button" type="submit">Save adjustment</button>
            </form>
          </div></details>

          <details className="surface-card form-card inventory-tool-disclosure">
            <summary><span><strong>Add a warehouse or stock location</strong><small>Create a warehouse, branch or shop floor to track inventory separately.</small></span><b>Open tool ⌄</b></summary><div className="inventory-tool-body">
            <form action={createInventoryLocationAction} className="stack-form">
              <label>Location name<input name="name" minLength={2} maxLength={120} required placeholder="e.g. Kano central warehouse" /></label>
              <button className="secondary-button" type="submit">Add location</button>
            </form>
          </div></details>
        </div>
      ) : (
        <p className="notice-info">Your role cannot make general stock adjustments or create stock locations. Transfer, count and replenishment permissions are shown separately below.</p>
      )}

      <section className="surface-card">
        <div className="section-heading">
          <div><h2>Warehouse transfers</h2><p className="muted">Create a transfer, dispatch it out of the source location, then confirm receipt at the destination.</p></div>
        </div>
        {canTransferStock ? (
          <details className="inventory-inline-disclosure"><summary>Create a warehouse transfer<span>Add up to four product variants</span></summary><form action={createInventoryTransferAction} className="stack-form">
            <div className="content-columns">
              <label>From warehouse<select name="source_location_id" required>{inventoryLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
              <label>To warehouse<select name="destination_location_id" required>{inventoryLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
            </div>
            <div className="section-heading"><div><h3>Transfer line items</h3><p className="muted">Add up to four variants to this transfer. Leave unused rows empty.</p></div></div>
            {Array.from({ length: 4 }, (_, index) => (
              <div className="content-columns" key={index}>
                <label>Product variant {index + 1}<select name="variant_id" required={index === 0} defaultValue=""><option value="">Choose a variant</option>{variantOptions.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.sku}</option>)}</select></label>
                <label>Quantity<input name="quantity" type="number" min="1" max="1000000000" step="1" /></label>
              </div>
            ))}
            <label>Transfer note<input name="notes" maxLength={500} placeholder="Optional transfer instruction" /></label>
            <button className="primary-button" type="submit" disabled={inventoryLocations.length < 2 || variantOptions.length === 0}>Create transfer draft</button>
          </form></details>
        ) : null}
        {transfers.length ? (
          <div className="invitation-list">
            {transfers.map((transfer) => (
              <article className="invitation-row" key={transfer.id}>
                <div className="invitation-details">
                  <strong>{transfer.reference} · {transfer.status.replace('_',' ')}</strong>
                  <small>{locationName(inventoryLocations,transfer.source_location_id)} → {locationName(inventoryLocations,transfer.destination_location_id)}</small>
                  <small>{(transfer.commerce_inventory_transfer_items ?? []).map((line) => getVariantLabel(line.variant_id) + ' × ' + line.quantity).join(' · ')}</small>
                  <small>{new Date(transfer.created_at).toLocaleString()}</small>
                </div>
                {canTransferStock && transfer.status === 'draft' ? (
                  <form action={dispatchInventoryTransferAction}>
                    <input type="hidden" name="transfer_id" value={transfer.id} />
                    <button className="table-action" type="submit">Dispatch</button>
                  </form>
                ) : null}
                {canTransferStock && transfer.status === 'in_transit' ? (
                  <form action={receiveInventoryTransferAction}>
                    <input type="hidden" name="transfer_id" value={transfer.id} />
                    <button className="table-action" type="submit">Confirm receipt</button>
                  </form>
                ) : null}
              </article>
            ))}
          </div>
        ) : <div className="empty-state"><strong>No warehouse transfers yet</strong><p>Transfers will appear here after you create a draft.</p></div>}
      </section>

      <div className="content-columns">
        <section className="surface-card form-card">
          <div className="section-heading"><div><h2>Cycle count & reconciliation</h2><p className="muted">Enter the physical quantity. The system records the original snapshot and variance before applying the adjustment.</p></div></div>
          {canCountStock ? (
            <details className="inventory-inline-disclosure"><summary>Start a cycle count<span>Record a physical stock check</span></summary><form action={recordInventoryCountAction} className="stack-form">
              <label>Warehouse<select name="location_id" required>{inventoryLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
              <div className="section-heading"><div><h3>Count line items</h3><p className="muted">Record up to four variants in one atomic cycle-count record. Leave unused rows empty.</p></div></div>
              {Array.from({ length: 4 }, (_, index) => (
                <div className="content-columns" key={index}>
                  <label>Product variant {index + 1}<select name="variant_id" required={index === 0} defaultValue=""><option value="">Choose a variant</option>{variantOptions.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.sku}</option>)}</select></label>
                  <label>Physical quantity counted<input name="counted_on_hand" type="number" min="0" step="1" /></label>
                </div>
              ))}
              <label>Count note<input name="notes" maxLength={500} placeholder="e.g. End-of-day count" /></label>
              <button className="primary-button" type="submit">Reconcile cycle count</button>
            </form></details>
          ) : <p className="notice-info">Your role cannot post cycle counts. Inventory clerks and warehouse operators can reconcile physical stock.</p>}
        </section>

        <section className="surface-card">
          <div className="section-heading"><div><h2>Recent cycle counts</h2><p className="muted">A permanent record of count snapshots and variances.</p></div></div>
          {counts.length ? (
            <div className="invitation-list">
              {counts.map((count) => {
                const lines = count.commerce_inventory_count_lines ?? [];
                return (
                  <article className="invitation-row" key={count.id}>
                    <div className="invitation-details">
                      <strong>{count.reference} · {lines.length} line item(s)</strong>
                      <small>{locationName(inventoryLocations,count.location_id)}</small>
                      {lines.map((line) => <small key={line.variant_id}>{getVariantLabel(line.variant_id)} · snapshot {line.snapshot_on_hand} → counted {line.counted_on_hand} · variance {line.variance > 0 ? '+' : ''}{line.variance}</small>)}
                      <small>{new Date(count.created_at).toLocaleString()}</small>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : <div className="empty-state"><strong>No cycle counts recorded</strong><p>Completed reconciliations will be listed here.</p></div>}
        </section>
      </div>

      <section className="surface-card">
        <div className="section-heading"><div><h2>Replenishment planning</h2><p className="muted">Set a reorder point and target available stock. Suggested quantities account for existing reservations.</p></div></div>
        {canReplenish ? (
          <details className="inventory-inline-disclosure"><summary>Set a replenishment rule<span>Choose a reorder point and target quantity</span></summary><form action={saveInventoryReorderRuleAction} className="stack-form">
            <div className="content-columns">
              <label>Product variant<select name="variant_id" required>{variantOptions.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.sku}</option>)}</select></label>
              <label>Warehouse<select name="location_id" required>{inventoryLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
              <label>Reorder when available stock is at or below<input name="reorder_point" type="number" min="0" step="1" required /></label>
              <label>Target available stock<input name="target_quantity" type="number" min="1" step="1" required /></label>
              <label>Supplier name (optional)<input name="preferred_supplier_name" maxLength={160} placeholder="Preferred supplier" /></label>
              <label>Lead time (days)<input name="lead_time_days" type="number" min="0" max="365" defaultValue="3" required /></label>
            </div>
            <button className="primary-button" type="submit" disabled={variantOptions.length === 0 || inventoryLocations.length === 0}>Save replenishment rule</button>
          </form></details>
        ) : null}
        {suggestions.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Product</th><th>Location</th><th>Available</th><th>Reorder point</th><th>Suggested quantity</th><th>Lead time</th><th>Order</th></tr></thead>
              <tbody>
                {suggestions.map((item) => {
                  const preferred = replenishmentSuppliers.find((supplier) => supplier.display_name.toLowerCase() === (item.preferred_supplier_name ?? '').toLowerCase());
                  return (
                    <tr key={item.rule_id}>
                      <td><strong>{item.product_title}</strong><small>{item.sku || item.variant_title}</small></td>
                      <td>{item.location_name}</td>
                      <td>{item.available_quantity}</td>
                      <td>{item.reorder_point}</td>
                      <td><strong>{item.recommended_quantity}</strong></td>
                      <td>{item.lead_time_days} days{item.preferred_supplier_name ? <small>{item.preferred_supplier_name}</small> : null}</td>
                      <td>{canReplenish ? <form action={createPurchaseOrderFromReplenishmentAction} className="stack-form">
                        <input type="hidden" name="variant_id" value={item.variant_id} />
                        <input type="hidden" name="location_id" value={item.location_id} />
                        <input type="hidden" name="quantity" value={item.recommended_quantity} />
                        <input type="hidden" name="lead_time_days" value={item.lead_time_days} />
                        {replenishmentSuppliers.length ? <>
                          <select name="supplier_id" aria-label={'Supplier for ' + item.product_title} defaultValue={preferred?.id ?? replenishmentSuppliers[0].id}>
                            {replenishmentSuppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.display_name}</option>)}
                          </select>
                          <button className="table-action" type="submit">Create draft PO</button>
                        </> : <small>Add an active supplier to create a PO.</small>}
                      </form> : <small>Purchasing permission required</small>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <div className="empty-state"><strong>No replenishment suggestions</strong><p>Set reorder rules to receive suggestions when available stock reaches your threshold.</p></div>}
        {rules.length ? <p className="fine-print">{rules.length} active replenishment rule{rules.length === 1 ? '' : 's'} configured.</p> : null}
      </section>

      <details className="surface-card inventory-reservation-disclosure">
        <summary>How stock reservations are recovered <span>Operational information</span></summary>
        <div className="inventory-tool-body">
          <p className="muted">Unpaid failed-checkout reservations expire after 30 minutes. Recovery releases stock only when payment attempts are terminal; pending or succeeded attempts keep their stock protected.</p>
          <p className="fine-print">Expired reservations are processed by the protected recovery worker. Any order with a stock-reservation mismatch is held for manual review instead of being partially released. A released order cannot be retried; the customer must create a fresh checkout.</p>
        </div>
      </details>

      <p className="fine-print">Workspace: {workspace.name}. Inventory movements, counts, transfers and replenishment-rule changes are workspace-scoped and audited.</p>
    </>
  );
}
