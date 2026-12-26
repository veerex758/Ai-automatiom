import { randomUUID } from 'node:crypto';
import { getMerchantContext } from '@/lib/merchant';
import { canOperatePos } from '@/lib/merchant-permissions';
import PosCart, { type PosChannelOption, type PosCustomerOption, type PosProductOption, type PosSelectOption } from './pos-cart';

type Props = { searchParams: Promise<{ error?: string }> };

export default async function PosPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canOperatePos(role)) {
    return (
      <section className="surface-card">
        <div className="page-heading"><div><p className="eyebrow">SELL ANYWHERE</p><h1>Point of sale</h1></div></div>
        <div className="empty-state"><strong>POS access is restricted</strong><p>A workspace owner, admin or manager must operate POS until a dedicated cashier permission is configured.</p></div>
      </section>
    );
  }
  const channelsQuery = supabase.from('commerce_sales_channels')
    .select('id,kind,display_name')
    .eq('workspace_id', workspace.id)
    .eq('status', 'active');
  const [variants, locations, channels] = await Promise.all([
    supabase.from('commerce_product_variants')
      .select('id,product_id,sku,title,price_minor,currency,commerce_products!inner(title,status)')
      .eq('workspace_id', workspace.id)
      .eq('commerce_products.status', 'active')
      .order('created_at', { ascending: false }),
    supabase.from('commerce_inventory_locations')
      .select('id,name')
      .eq('workspace_id', workspace.id)
      .order('created_at'),
    role === 'cashier' ? channelsQuery.eq('kind', 'pos') : channelsQuery
  ]);
  const customers = role === 'cashier'
    ? { data: [] as Array<{ id: string; full_name: string | null; email: string | null; phone: string | null }> }
    : await supabase.from('commerce_customers')
        .select('id,full_name,email,phone')
        .eq('workspace_id', workspace.id)
        .order('full_name');

  const products: PosProductOption[] = (variants.data ?? []).map((variant: {
    id: string; sku: string | null; title: string; price_minor: number; currency: string;
    commerce_products?: { title: string; status: string }[] | null;
  }) => ({
    id: variant.id,
    sku: variant.sku,
    title: variant.title,
    price_minor: Number(variant.price_minor),
    currency: variant.currency,
    product_name: variant.commerce_products?.[0]?.title ?? 'Product'
  }));
  const stockLocations: PosSelectOption[] = (locations.data ?? []).map((location: { id: string; name: string }) => location);
  const salesChannels: PosChannelOption[] = (channels.data ?? []).map((channel: { id: string; display_name: string }) => channel);
  const buyerOptions: PosCustomerOption[] = (customers.data ?? []).map((customer: {
    id: string; full_name: string | null; email: string | null; phone: string | null;
  }) => ({
    id: customer.id,
    label: customer.full_name || customer.email || customer.phone || 'Customer'
  }));

  return (
    <>
      <div className="page-heading">
        <div><p className="eyebrow">SELL ANYWHERE</p><h1>Point of sale</h1><p className="muted">Build a multi-item basket for a counter sale or channel order.</p></div>
      </div>
      {params.error === 'payment_permission' ? <p className="notice-error">Cashier accounts can record cash counter sales only. Ask a manager to handle transfers or online payments.</p> : null}
      {params.error === 'customer_email' ? <p className="notice-error">Online checkout needs a customer selected with a valid email address. No payment order was created.</p> : null}
      {params.error === 'currency' ? <p className="notice-error">Online Paystack and Flutterwave checkout currently supports NGN orders only. Use cash or bank transfer for this currency.</p> : params.error === 'payment_not_configured' ? <p className="notice-error">Online payments are not enabled because provider API credentials and webhook verification secrets are not fully configured.</p> : params.error ? <p className="notice-error">The order could not be placed. Check stock, product and channel.</p> : null}
      <div className="content-columns">
        <section className="surface-card">
          <div className="section-heading"><div><h2>New sale</h2><p className="muted">Every line is validated and reserved in one database transaction.</p></div></div>
          <PosCart
            products={products}
            locations={stockLocations}
            channels={salesChannels}
            customers={buyerOptions}
            idempotencyKey={randomUUID()}
            defaultCurrency={workspace.default_currency}
            allowNonCashPayments={role !== 'cashier'}
            showCustomerSelection={role !== 'cashier'}
          />
          {!products.length ? <div className="empty-state"><strong>No active products</strong><p>Add a product before recording a sale.</p></div> : null}
        </section>
        <aside className="surface-card side-info">
          <h2>Point of sale</h2>
          <div className="info-line"><span>▣</span><div><strong>Multi-item basket</strong><p>Add several items to one order. Pricing is recalculated server-side from the current catalogue.</p></div></div>
          <div className="info-line"><span>◉</span><div><strong>Channel tracking</strong><p>Choose physical POS, WhatsApp, social or another active channel.</p></div></div>
          <div className="info-line"><span>⌂</span><div><strong>Payment safety</strong><p>{role === 'cashier' ? 'Cashier access records the cash actually received and calculates change. Other payment methods are reserved for authorised operators.' : 'Cash is recorded as collected; transfers remain pending and online payments require provider verification.'}</p></div></div>
          <p className="fine-print">This is a browser-based POS. Card-terminal integrations, cash-drawer peripherals, barcode scanners and receipt printers have not been integrated.</p>
        </aside>
      </div>
    </>
  );
}
