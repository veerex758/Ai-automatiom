import { getMerchantContext } from '@/lib/merchant';
import { canManageStores } from '@/lib/merchant-permissions';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { COMMERCE_WEBHOOK_EVENTS } from '@/lib/outbound-webhooks';
import WebhookManager from '../webhook-manager';

export const dynamic = 'force-dynamic';

export default async function DeveloperWebhooksPage() {
  const { workspace, role } = await getMerchantContext();
  if (!canManageStores(role)) return <section className="surface-card"><h1>Outbound webhooks</h1><p className="muted">Only workspace owners and admins can manage outgoing webhooks.</p></section>;
  let endpoints: Array<{id:string;label:string;url:string;event_types:string[];is_active:boolean;created_at:string}>=[];
  let deliveries: Array<{id:string;endpoint_id:string;event_key:string;event_type:string;status:string;attempt_count:number;next_attempt_at:string;last_http_status:number|null;last_error_code:string|null;delivered_at:string|null;created_at:string}>=[];
  let setupError='';
  try {
    const admin=createCommerceAdminClient();
    const [endpointResult,deliveryResult]=await Promise.all([
      admin.from('commerce_webhook_endpoints').select('id,label,url,event_types,is_active,created_at').eq('workspace_id',workspace.id).order('created_at',{ascending:false}).limit(50),
      admin.from('commerce_outbound_webhook_deliveries').select('id,endpoint_id,event_key,event_type,status,attempt_count,next_attempt_at,last_http_status,last_error_code,delivered_at,created_at').eq('workspace_id',workspace.id).order('created_at',{ascending:false}).limit(50)
    ]);
    if(endpointResult.error||deliveryResult.error) setupError='The outbound webhook migration is not available on this database yet.';
    else {
      endpoints=(endpointResult.data??[]) as typeof endpoints;
      deliveries=(deliveryResult.data??[]) as typeof deliveries;
    }
  } catch {
    setupError='Commerce server credentials are not configured for webhook management.';
  }

  return <>
    <div className="page-heading"><div><p className="eyebrow">PLATFORM &amp; INTEGRATIONS</p><h1>Outbound webhooks</h1><p className="muted">Deliver signed, retryable events to systems you control.</p></div></div>
    <WebhookManager initialEndpoints={endpoints} initialDeliveries={deliveries} supportedEvents={[...COMMERCE_WEBHOOK_EVENTS]} setupError={setupError}/>
  </>;
}
