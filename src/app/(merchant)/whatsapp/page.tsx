import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { formatMinorAmount } from '@/lib/money';
import { captureWhatsAppOrderAction } from '@/app/actions/merchant';
import WhatsAppIntegrationPanel from '@/components/merchant/whatsapp-integration-panel';
import { canManageStores } from '@/lib/merchant-permissions';

type Props = { searchParams: Promise<{ error?: string; created?: string; order?: string; phone?: string }> };
type Variant = { id: string; sku: string | null; title: string; price_minor: number; currency: string; commerce_products?: { title: string; status: string }[] | null };
type Location = { id: string; name: string };
type WhatsAppContact = { id: string; phone_e164: string; display_name: string | null; order_updates_opted_in: boolean; marketing_opted_in: boolean; opted_out_at: string | null; last_inbound_at: string | null; service_window_expires_at: string | null };
type WhatsAppIntegration = { waba_id: string; phone_number_id: string; display_phone_number: string; verified_name: string | null; status: 'active' | 'paused' | 'needs_reauth'; last_verified_at: string };

export default async function WhatsAppOrdersPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (role === 'cashier') redirect('/pos');
  const onlinePaymentSupported = workspace.default_currency === 'NGN';
  const [variants, locations, orderResult, integrationResult, contactsResult] = await Promise.all([
    supabase.from('commerce_product_variants')
      .select('id,sku,title,price_minor,currency,commerce_products!inner(title,status)')
      .eq('workspace_id', workspace.id)
      .eq('commerce_products.status', 'active')
      .order('created_at', { ascending: false }),
    supabase.from('commerce_inventory_locations')
      .select('id,name')
      .eq('workspace_id', workspace.id)
      .order('created_at'),
    params.order
      ? supabase.from('commerce_orders')
          .select('id,order_number,total_minor,currency')
          .eq('id', params.order)
          .eq('workspace_id', workspace.id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.from('commerce_whatsapp_integrations')
      .select('waba_id,phone_number_id,display_phone_number,verified_name,status,last_verified_at')
      .eq('workspace_id', workspace.id).maybeSingle(),
    supabase.from('commerce_whatsapp_contacts')
      .select('id,phone_e164,display_name,order_updates_opted_in,marketing_opted_in,opted_out_at,last_inbound_at,service_window_expires_at')
      .eq('workspace_id', workspace.id).order('updated_at', { ascending: false }).limit(100)
  ]);

  const phoneDigits = (params.phone ?? '').replace(/\D/g, '');
  const order = orderResult.data;
  const whatsappUrl = order && /^\d{8,15}$/.test(phoneDigits)
    ? `https://wa.me/${phoneDigits}?text=${encodeURIComponent(`Hello! Your order ${order.order_number} has been recorded. Total: ${formatMinorAmount(order.total_minor, order.currency)}. Reply here if you need any help.`)}`
    : null;
  const idempotencyKey = randomUUID();

  return (
    <>
      <div className="page-heading">
        <div><p className="eyebrow">SOCIAL COMMERCE</p><h1>WhatsApp orders</h1><p className="muted">Turn an incoming WhatsApp conversation into a stock-aware order and customer record.</p></div>
      </div>
      {params.error === 'customer_email' ? <p className="notice-error">Paystack and Flutterwave require the buyer&apos;s email address. No order was created.</p> : params.error === 'currency' ? <p className="notice-error">Online Paystack and Flutterwave checkout currently supports NGN orders only. Use cash or bank transfer for this currency.</p> : params.error === 'payment_not_configured' ? <p className="notice-error">Online payments are not enabled because provider API credentials and webhook verification secrets are not fully configured.</p> : params.error ? <p className="notice-error">The order could not be captured. Check the customer, product, stock location and WhatsApp channel.</p> : null}
      {params.created && order ? <section className="surface-card">
        <div className="section-heading"><div><h2>Order captured</h2><p className="muted">{order.order_number} · {formatMinorAmount(order.total_minor, order.currency)}</p></div></div>
        <p>The order is saved against your WhatsApp sales channel. You can open a pre-filled message to confirm it with the customer.</p>
        {whatsappUrl ? <a className="primary-button link-button" href={whatsappUrl} target="_blank" rel="noopener noreferrer">Open WhatsApp chat</a> : null}
        <p className="fine-print">The message is not sent automatically. Review it in WhatsApp and press Send.</p>
      </section> : null}
      <WhatsAppIntegrationPanel
        initialIntegration={integrationResult.error ? null : (integrationResult.data as WhatsAppIntegration | null)}
        initialContacts={(contactsResult.data ?? []) as WhatsAppContact[]}
        canConnect={canManageStores(role)}
      />
      {integrationResult.error ? <p className="notice-info">The official Meta integration migration has not been applied to this database. Assisted order capture remains available until the release migration and provider configuration are complete.</p> : null}
      <div className="content-columns">
        <section className="surface-card form-card">
          <div className="section-heading"><div><h2>Capture incoming order</h2><p className="muted">Enter the item details agreed in the customer chat.</p></div></div>
          <form action={captureWhatsAppOrderAction} className="stack-form">
            <input type="hidden" name="idempotency_key" value={idempotencyKey} />
            <label>Customer name<input name="customer_name" required minLength={2} maxLength={120} placeholder="Customer's full name" /></label>
            <label>WhatsApp number<input name="customer_phone" required type="tel" inputMode="tel" placeholder="+2348012345678" /></label>
            <label>Email (required for Paystack / Flutterwave)<input name="customer_email" type="email" placeholder="customer@example.com" /></label>
            <label>Product<select name="variant_id" required>{(variants.data ?? []).map((variant: Variant) => <option key={variant.id} value={variant.id}>{variant.commerce_products?.[0]?.title} · {variant.sku || variant.title} · {formatMinorAmount(variant.price_minor, variant.currency)}</option>)}</select></label>
            <label>Stock location<select name="location_id" required>{(locations.data ?? []).map((location: Location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
            <div className="form-row">
              <label>Quantity<input name="quantity" type="number" min="1" max="10000" step="1" defaultValue="1" required /></label>
              <label>Payment method<select name="payment_provider"><option value="bank_transfer">Bank transfer (pending confirmation)</option>{onlinePaymentSupported ? <><option value="paystack">Paystack checkout</option><option value="flutterwave">Flutterwave checkout</option></> : null}</select></label>
            </div>
            <p className="fine-print">Cash-on-delivery is not enabled yet because this capture flow cannot verify cash collection. Bank transfers stay pending until confirmed; online checkout uses the provider verification flow.</p>
            {!onlinePaymentSupported ? <p className="fine-print">Online Paystack and Flutterwave checkout is currently available for NGN orders only. Use bank transfer for this workspace currency.</p> : null}
            <button className="primary-button" type="submit" disabled={!variants.data?.length || !locations.data?.length}>Save WhatsApp order</button>
          </form>
        </section>
        <aside className="surface-card side-info">
          <h2>How this works</h2>
          <div className="info-line"><span>1</span><div><strong>Capture the chat order</strong><p>Customer identity, sales channel, product and quantity are recorded in your workspace.</p></div></div>
          <div className="info-line"><span>2</span><div><strong>Reserve available stock</strong><p>Order placement uses the same atomic inventory reservation as POS orders.</p></div></div>
          <div className="info-line"><span>3</span><div><strong>Confirm in WhatsApp</strong><p>Open a pre-filled message and send it yourself after checking the order.</p></div></div>
          <p className="fine-print">This is the manual order-capture fallback. The official Meta connection and signed webhook inbox are provided in the WhatsApp integration panel above when the integration is configured.</p>
        </aside>
      </div>
    </>
  );
}
