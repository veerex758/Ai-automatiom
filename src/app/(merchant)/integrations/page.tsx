import { redirect } from 'next/navigation';
import { saveIntegrationSettingsAction, startProviderSandboxTestAction } from '@/app/actions/business-operations';
import { getMerchantContext } from '@/lib/merchant';
import { canReadIntegrations } from '@/lib/merchant-permissions';

type Props = { searchParams: Promise<{ error?: string; saved?: string }> };
type Integration = { id: string; provider: string; environment: string; status: string; credential_reference: string | null; webhook_url: string | null; last_verified_at: string | null };
type TestRun = { id: string; provider: string; environment: string; status: string; provider_reference: string | null; transaction_id: string | null; amount_minor: number; currency: string; payment_url: string | null; error_code: string | null; initialized_at: string | null; webhook_received_at: string | null; verified_at: string | null; created_at: string };

const PROVIDERS = [
  ['paystack','Paystack'],
  ['flutterwave','Flutterwave'],
  ['whatsapp','WhatsApp Cloud API'],
  ['outbound_webhooks','Outbound webhooks']
] as const;

export default async function IntegrationsPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canReadIntegrations(role)) redirect('/dashboard');

  const [integrationResult, runResult] = await Promise.all([
    supabase.from('commerce_integrations')
      .select('id,provider,environment,status,credential_reference,webhook_url,last_verified_at')
      .eq('workspace_id', workspace.id).order('provider'),
    supabase.from('commerce_integration_test_runs')
      .select('id,provider,environment,status,provider_reference,transaction_id,amount_minor,currency,payment_url,error_code,initialized_at,webhook_received_at,verified_at,created_at')
      .eq('workspace_id', workspace.id).order('created_at', { ascending: false }).limit(30)
  ]);
  const integrations = (integrationResult.data ?? []) as Integration[];
  const runs = (runResult.data ?? []) as TestRun[];
  const canManage = role === 'owner' || role === 'admin';
  const canTest = role === 'owner' || role === 'admin';

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">CONNECTED SERVICES</p>
          <h1>Integrations</h1>
          <p className="muted">Manage provider environments and verify real sandbox payment initialization, signed webhook delivery and provider-side transaction status.</p>
        </div>
      </div>
      {params.saved ? <p className="notice-success">Integration settings saved.</p> : null}
      {params.error ? <p className="notice-error">Integration verification did not complete. Check sandbox credentials, callback routing and signed webhook configuration.</p> : null}
      {integrationResult.error || runResult.error ? <p className="notice-error">Integration records could not be loaded.</p> : null}

      <section className="surface-card">
        <div className="section-heading"><div><h2>Workspace integrations</h2><p className="muted">Only environment variable names can be stored here. Secret values remain in deployment secrets.</p></div></div>
        <div className="invitation-list">
          {integrations.map((integration) => (
            <article className="invitation-row" key={integration.id}>
              <div className="invitation-details">
                <strong>{PROVIDERS.find(([key]) => key === integration.provider)?.[1] ?? integration.provider}</strong>
                <small>{integration.environment} · {integration.status.replaceAll('_',' ')}</small>
                <small>Credential reference: {integration.credential_reference || 'not set'} · Webhook: {integration.webhook_url || 'not set'}</small>
                <small>Last verified: {integration.last_verified_at ? new Date(integration.last_verified_at).toLocaleString() : 'not verified'}</small>
              </div>
              {canManage ? (
                <details>
                  <summary>Configure</summary>
                  <form action={saveIntegrationSettingsAction} className="stack-form">
                    <input type="hidden" name="provider" value={integration.provider} />
                    <label>Environment<select name="environment" defaultValue={integration.environment}>
                      <option value="sandbox">Sandbox</option><option value="production">Production</option>
                    </select></label>
                    <label>Secret environment variable name<input name="credential_reference" maxLength={80} defaultValue={integration.credential_reference ?? ''} placeholder="PAYSTACK_SANDBOX_SECRET_KEY" /></label>
                    <label>Webhook URL<input name="webhook_url" type="url" defaultValue={integration.webhook_url ?? ''} placeholder="https://commerce.example/api/webhooks/..." /></label>
                    <button className="table-action" type="submit">Save configuration</button>
                  </form>
                </details>
              ) : null}
            </article>
          ))}
          {!integrations.length ? <div className="empty-state"><strong>No integrations configured</strong><p>Integration metadata is seeded when the workspace is created.</p></div> : null}
        </div>
      </section>

      <div className="content-columns">
        <section className="surface-card form-card">
          <div className="section-heading"><div><h2>Run sandbox payment test</h2><p className="muted">Creates a real provider sandbox transaction request. The test remains unverified until its signed webhook arrives and the transaction is independently checked with the provider API.</p></div></div>
          {canTest ? (
            <form action={startProviderSandboxTestAction} className="stack-form">
              <label>Provider<select name="provider" defaultValue="paystack">
                <option value="paystack">Paystack sandbox</option>
                <option value="flutterwave">Flutterwave sandbox</option>
              </select></label>
              <label>Test amount (minor units)<input name="amount_minor" type="number" min="100" max="100000" step="100" defaultValue="10000" required /></label>
              <p className="fine-print">The test uses only PAYSTACK_SANDBOX_SECRET_KEY or FLUTTERWAVE_SANDBOX_SECRET_KEY. It never falls back to production keys. A verified webhook and matching provider transaction are both required.</p>
              <button className="primary-button" type="submit">Initialize sandbox payment</button>
            </form>
          ) : <p className="notice-info">Only workspace owners and admins can initialize sandbox payment transactions.</p>}
        </section>

        <section className="surface-card">
          <div className="section-heading"><div><h2>Verification history</h2><p className="muted">{runs.length} most recent integration checks.</p></div></div>
          {runs.length ? (
            <div className="invitation-list">
              {runs.map((run) => (
                <article className="invitation-row" key={run.id}>
                  <div className="invitation-details">
                    <strong>{run.provider} · {run.status.replaceAll('_',' ')}</strong>
                    <small>{run.environment} · {run.currency} {run.amount_minor} minor units · {new Date(run.created_at).toLocaleString()}</small>
                    <small>Reference: {run.provider_reference || 'not initialized'} · Transaction: {run.transaction_id || 'not verified'}</small>
                    <small>Webhook: {run.webhook_received_at ? new Date(run.webhook_received_at).toLocaleString() : 'not received'} · Verified: {run.verified_at ? new Date(run.verified_at).toLocaleString() : 'not verified'}</small>
                    {run.error_code ? <small>Failure: {run.error_code}</small> : null}
                  </div>
                  {run.payment_url && run.status === 'initialized' ? <a className="table-action" href={run.payment_url} target="_blank" rel="noreferrer">Open sandbox checkout</a> : null}
                  {['initialized','webhook_received'].includes(run.status) ? (
                    <a className="table-action" href={'/integrations/return?test_run_id=' + encodeURIComponent(run.id)}>Check test</a>
                  ) : null}
                </article>
              ))}
            </div>
          ) : <div className="empty-state"><strong>No sandbox runs yet</strong><p>Initialize a sandbox payment to verify provider API and webhook behaviour.</p></div>}
        </section>
      </div>
    </>
  );
}
