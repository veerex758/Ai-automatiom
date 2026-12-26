import { getMerchantContext } from '@/lib/merchant';
import { canManageStores } from '@/lib/merchant-permissions';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import StoreDomainsManager, { type StoreDomainView } from './store-domains-manager';

export const dynamic = 'force-dynamic';

export default async function StoreDomainsPage() {
  const { workspace, role, supabase } = await getMerchantContext();
  if (!canManageStores(role)) {
    return <section className="surface-card"><h1>Custom domains</h1><p className="muted">Only workspace owners and admins can connect or remove domains.</p></section>;
  }

  const storesResult = await supabase.from('commerce_stores')
    .select('id,name,slug,status')
    .eq('workspace_id', workspace.id)
    .order('created_at');

  let domains: StoreDomainView[] = [];
  let setupError = '';
  try {
    const admin = createCommerceAdminClient();
    const result = await admin.from('commerce_store_domains')
      .select('id,domain,store_id,status,vercel_verified,dns_verified,required_dns_records,last_checked_at,last_error_code,ssl_status,ssl_valid_from,ssl_expires_at,ssl_fingerprint,ssl_last_checked_at,ssl_error_code,removed_at,created_at')
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false });
    if (result.error) setupError = 'The custom-domain migration is not available on this database yet.';
    else domains = (result.data ?? []) as StoreDomainView[];
  } catch {
    setupError = 'Commerce server credentials are not configured for domain management.';
  }

  const stores = (storesResult.data ?? []).map(store => ({
    id: store.id, name: store.name, slug: store.slug, status: store.status
  }));

  return (
    <>
      <div className="page-heading">
        <div><p className="eyebrow">STOREFRONT &amp; BRAND</p><h1>Custom domains</h1><p className="muted">Connect a domain you own to an active Commerce storefront.</p></div>
      </div>
      <StoreDomainsManager stores={stores} initialDomains={domains} setupError={setupError} />
    </>
  );
}
