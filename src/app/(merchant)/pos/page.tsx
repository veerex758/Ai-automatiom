import { randomUUID } from 'node:crypto';
import { placeOrderAction } from '@/app/actions/merchant';
import { getMerchantContext } from '@/lib/merchant';
import { formatMinorAmount } from '@/lib/money';

type Props = { searchParams: Promise<{ error?: string }> };
type PosVariant = { id: string; sku: string | null; title: string; price_minor: number; currency: string; commerce_products?: { title: string; status: string } | null };
type PosLocation = { id: string; name: string };
type PosChannel = { id: string; kind: string; display_name: string };
type PosCustomer = { id: string; full_name: string | null; email: string | null; phone: string | null };
type PosVariant = { id: string; sku: string | null; title: string; price_minor: number; currency: string; commerce_products?: { title: string; status: string } | null };
type PosLocation = { id: string; name: string };
type PosChannel = { id: string; kind: string; display_name: string };
type PosCustomer = { id: string; full_name: string | null; email: string | null; phone: string | null };

export default async function PosPage({ searchParams }: Props) {
  const params = await searchParams;
  const idempotencyKey = randomUUID();
  const { supabase, workspace } = await getMerchantContext();
  const [variants, locations, channels, customers] = await Promise.all([
    supabase.from('commerce_product_variants').select('id,product_id,sku,title,price_minor,currency,commerce_products!inner(title,status)').eq('workspace_id', workspace.id).eq('commerce_products.status', 'active').order('created_at', { ascending: false }),
    supabase.from('commerce_inventory_locations').select('id,name').eq('workspace_id', workspace.id).order('created_at'),
    supabase.from('commerce_sales_channels').select('id,kind,display_name').eq('workspace_id', workspace.id).eq('status', 'active'),
    supabase.from('commerce_customers').select('id,full_name,email,phone').eq('workspace_id', workspace.id).order('full_name')
  ]);

  return (
    <>
      <div className="page-heading"><div><p className="eyebrow">SELL ANYWHERE</p><h1>Point of sale</h1><p className="muted">Record a counter sale or capture an order from another channel.</p></div></div>
      {params.error ? <p className="notice-error">The order could not be placed. Check stock, product and channel.</p> : null}
      <div className="content-columns">
        <section className="surface-card"><div className="section-heading"><div><h2>New sale</h2><p className="muted">Stock is reserved atomically when the order is placed.</p></div></div>
          <form action={placeOrderAction} className="stack-form">
            <input type="hidden" name="idempotency_key" value={idempotencyKey} />
            <label>Product<select name="variant_id" required>{(variants.data ?? []).map((variant: PosVariant) => <option key={variant.id} value={variant.id}>{variant.commerce_products?.title} · {variant.sku || variant.title} · {formatMinorAmount(variant.price_minor, variant.currency)}</option>)}</select></label>
            <label>Stock location<select name="location_id" required>{(locations.data ?? []).map((location: PosLocation) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
            <label>Sales channel<select name="channel_id" required>{(channels.data ?? []).map((channel: PosChannel) => <option key={channel.id} value={channel.id}>{channel.display_name}</option>)}</select></label>
            <label>Customer (optional)<select name="customer_id" defaultValue=""><option value="">Walk-in / not recorded</option>{(customers.data ?? []).map((customer: PosCustomer) => <option key={customer.id} value={customer.id}>{customer.full_name || customer.email || customer.phone}</option>)}</select></label>
            <div className="form-row"><label>Quantity<input name="quantity" type="number" min="1" max="10000" step="1" defaultValue="1" required /></label><label>Payment method<select name="payment_provider"><option value="cash">Cash</option><option value="bank_transfer">Bank transfer (record pending)</option><option value="paystack">Paystack checkout</option><option value="flutterwave">Flutterwave checkout</option></select></label></div>
            <button className="primary-button" type="submit" disabled={!variants.data?.length || !locations.data?.length || !channels.data?.length}>Create order</button>
          </form>
        </section>
        <aside className="surface-card side-info"><h2>Built for every way you sell</h2><div className="info-line"><span>▣</span><div><strong>Physical store</strong><p>Record counter sales and track the cash drawer outside this app.</p></div></div><div className="info-line"><span>◉</span><div><strong>WhatsApp and social</strong><p>Choose the channel and record the customer&apos;s order details here.</p></div></div><div className="info-line"><span>⌂</span><div><strong>Online checkout</strong><p>Start a secure Paystack or Flutterwave payment for eligible NGN orders.</p></div></div><p className="fine-print">Card payments are marked paid only after a server-verified gateway webhook, not a redirect.</p></aside>
      </div>
    </>
  );
}
