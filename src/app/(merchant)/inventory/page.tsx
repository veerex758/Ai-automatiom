import { redirect } from 'next/navigation';
import { adjustInventoryAction, createInventoryLocationAction } from '@/app/actions/merchant';
import { getMerchantContext } from '@/lib/merchant';
import { canManageInventory } from '@/lib/merchant-permissions';

type Props = { searchParams: Promise<{ error?: string; adjusted?: string; location?: string }> };
type InventoryLevel = { id: string; variant_id: string; location_id: string; quantity_on_hand: number; quantity_reserved: number; commerce_product_variants?: { sku: string | null; title: string }[] | null };
type InventoryLocation = { id: string; name: string };
type VariantProduct = { id: string; commerce_products?: { title: string }[] | null };

export default async function InventoryPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (role === 'cashier') redirect('/pos');
  const canEditInventory = canManageInventory(role);
  const [levels, locations] = await Promise.all([
    supabase.from('commerce_inventory_levels').select('id,variant_id,location_id,quantity_on_hand,quantity_reserved,updated_at,commerce_product_variants!inner(id,sku,title,product_id)').eq('workspace_id', workspace.id).order('updated_at', { ascending: false }),
    supabase.from('commerce_inventory_locations').select('id,name').eq('workspace_id', workspace.id).order('created_at')
  ]);

  const variantIds = [...new Set((levels.data ?? []).map((level: InventoryLevel) => level.variant_id))];
  const products = variantIds.length ? await supabase.from('commerce_product_variants').select('id,product_id,commerce_products!inner(title)').in('id', variantIds).eq('workspace_id', workspace.id) : { data: [] };
  const productNames = new Map((products.data ?? []).map((variant: VariantProduct) => [variant.id, variant.commerce_products?.[0]?.title ?? 'Product']));

  return (
    <>
      <div className="page-heading"><div><p className="eyebrow">STOCK CONTROL</p><h1>Inventory</h1><p className="muted">See available units and adjust stock with an audit reason.</p></div></div>
      {params.adjusted ? <p className="notice-success">Stock adjustment saved.</p> : null}
      {params.location ? <p className="notice-success">Stock location created.</p> : null}
      {params.error === 'permission' ? <p className="notice-error">Your role does not permit inventory adjustments.</p> : params.error ? <p className="notice-error">Stock could not be adjusted. A change cannot take available stock below reserved units.</p> : null}
      <section className="surface-card">
        <div className="section-heading"><div><h2>Stock levels</h2><p className="muted">Reserved quantities are already committed to open orders.</p></div></div>
        {levels.data?.length ? <div className="table-wrap"><table><thead><tr><th>Product / SKU</th><th>Location</th><th>On hand</th><th>Reserved</th><th>Available</th></tr></thead><tbody>
          {levels.data.map((level: InventoryLevel) => <tr key={level.id}><td><strong>{productNames.get(level.variant_id) ?? 'Product'}</strong><small>{level.commerce_product_variants?.[0]?.sku || 'No SKU'}</small></td><td>{locations.data?.find((location: InventoryLocation) => location.id === level.location_id)?.name ?? 'Location'}</td><td>{level.quantity_on_hand}</td><td>{level.quantity_reserved}</td><td><strong>{level.quantity_on_hand - level.quantity_reserved}</strong></td></tr>)}
        </tbody></table></div> : <div className="empty-state"><span className="empty-icon">▦</span><strong>No stock tracked yet</strong><p>Create a product and set its opening stock.</p></div>}
      </section>
      {canEditInventory ? <section className="surface-card form-card narrow-form">
        <div className="section-heading"><div><h2>Adjust stock</h2><p className="muted">Use positive numbers to add stock, negative to remove.</p></div></div>
        <form action={adjustInventoryAction} className="stack-form">
          <label>Product variant<select name="variant_id" required>{(levels.data ?? []).map((level: InventoryLevel) => <option key={level.variant_id} value={level.variant_id}>{productNames.get(level.variant_id) ?? 'Product'} · {level.commerce_product_variants?.[0]?.sku || 'Default'}</option>)}</select></label>
          <label>Location<select name="location_id" required>{(locations.data ?? []).map((location: InventoryLocation) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
          <label>Quantity change<input name="delta" type="number" step="1" required placeholder="e.g. 12 or -2" /></label>
          <label>Reason<input name="reason" maxLength={240} required placeholder="e.g. New stock delivery" /></label>
          <button className="primary-button" type="submit">Save adjustment</button>
        </form>
      </section> : <p className="notice-info">Your role has read-only inventory access. Owners, admins and managers can make audited stock changes.</p>}
      {canEditInventory ? <section className="surface-card form-card narrow-form">
        <div className="section-heading"><div><h2>Add a stock location</h2><p className="muted">Create a warehouse, branch or shop floor to track inventory separately.</p></div></div>
        <form action={createInventoryLocationAction} className="stack-form">
          <label>Location name<input name="name" minLength={2} maxLength={120} required placeholder="e.g. Ikeja warehouse" /></label>
          <button className="secondary-button" type="submit">Add location</button>
        </form>
      </section> : null}
      <p className="fine-print">Workspace: {workspace.name}. Staff can view stock, while only owners, admins and managers can adjust it. New locations start with zero stock; use an audited adjustment to receive stock.</p>
    </>
  );
}
