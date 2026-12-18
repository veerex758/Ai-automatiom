import Link from 'next/link';
import { getMerchantContext } from '@/lib/merchant';
import { canManageStores } from '@/lib/merchant-permissions';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import DeveloperKeysManager, { type DeveloperKeySummary } from './developer-keys-manager';

export const dynamic = 'force-dynamic';

export default async function DeveloperPage() {
  const { workspace, role } = await getMerchantContext();
  if (!canManageStores(role)) {
    return <section className="surface-card"><h1>Developer tools</h1><p className="muted">Only workspace owners and admins can manage integration credentials.</p></section>;
  }

  let keys: DeveloperKeySummary[] = [];
  let setupError = '';
  try {
    const admin = createCommerceAdminClient();
    const result = await admin.from('commerce_api_keys')
      .select('id,label,key_prefix,scopes,created_at,last_used_at,expires_at,revoked_at')
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false })
      .limit(50);
    if (result.error) setupError = 'The Developer API migration is not available on this database yet.';
    else keys = (result.data ?? []) as DeveloperKeySummary[];
  } catch {
    setupError = 'Commerce server credentials are not configured for this environment.';
  }

  return (
    <>
      <div className="page-heading">
        <div><p className="eyebrow">PLATFORM & INTEGRATIONS</p><h1>Developer tools</h1><p className="muted">Create scoped credentials for trusted systems that connect to this workspace.</p></div>
      </div>
      <div className="surface-card developer-webhook-link">
        <div><h2>Outbound webhooks</h2><p className="muted">Send signed, retryable order and catalogue events to systems you control.</p></div>
        <Link className="secondary-button link-button" href="/developer/webhooks">Manage outbound webhooks</Link>
      </div>
      <DeveloperKeysManager initialKeys={keys} setupError={setupError} />
    </>
  );
}
