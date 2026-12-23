import { redirect } from 'next/navigation';
import { verifyProviderSandboxTestAction } from '@/app/actions/business-operations';
import { getMerchantContext } from '@/lib/merchant';
import { canReadIntegrations } from '@/lib/merchant-permissions';

type Props = { searchParams: Promise<{ test_run_id?: string; verified?: string; error?: string }> };
type TestRun = {
  id: string; provider: string; environment: string; status: string;
  provider_reference: string | null; transaction_id: string | null;
  amount_minor: number; currency: string; payment_url: string | null;
  error_code: string | null; initialized_at: string | null;
  webhook_received_at: string | null; verified_at: string | null;
};

export default async function IntegrationReturnPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canReadIntegrations(role)) redirect('/dashboard');
  const id = params.test_run_id?.trim() ?? '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    redirect('/integrations?error=invalid');
  }
  const { data, error } = await supabase.from('commerce_integration_test_runs')
    .select('id,provider,environment,status,provider_reference,transaction_id,amount_minor,currency,payment_url,error_code,initialized_at,webhook_received_at,verified_at')
    .eq('id', id).eq('workspace_id', workspace.id).single();
  if (error || !data) redirect('/integrations?error=run');
  const run = data as TestRun;

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">SANDBOX VERIFICATION</p>
          <h1>{run.provider} test transaction</h1>
          <p className="muted">The transaction is verified only after a signed webhook has been received and the provider API confirms the exact transaction, reference, amount and currency.</p>
        </div>
      </div>
      {params.verified ? <p className="notice-success">Sandbox transaction verified by provider API and signed webhook evidence.</p> : null}
      {params.error ? <p className="notice-error">Verification did not complete: {params.error.replaceAll('_',' ')}.</p> : null}

      <section className="surface-card">
        <div className="section-heading"><div><h2>Transaction evidence</h2><p className="muted">Test run ID: {run.id}</p></div></div>
        <div className="metric-grid">
          <div><small>Provider</small><strong>{run.provider}</strong></div>
          <div><small>Environment</small><strong>{run.environment}</strong></div>
          <div><small>Status</small><strong>{run.status.replaceAll('_',' ')}</strong></div>
          <div><small>Amount</small><strong>{run.currency} {run.amount_minor} minor units</strong></div>
        </div>
        <p>Provider reference: <strong>{run.provider_reference || 'not available yet'}</strong></p>
        <p>Provider transaction ID: <strong>{run.transaction_id || 'not available yet'}</strong></p>
        <p>Initialized: {run.initialized_at ? new Date(run.initialized_at).toLocaleString() : 'not initialized'}</p>
        <p>Signed webhook received: {run.webhook_received_at ? new Date(run.webhook_received_at).toLocaleString() : 'not received'}</p>
        <p>Provider API verified: {run.verified_at ? new Date(run.verified_at).toLocaleString() : 'not verified'}</p>
        {run.payment_url && run.status === 'initialized' ? (
          <a className="primary-button" href={run.payment_url} target="_blank" rel="noreferrer">Continue sandbox checkout</a>
        ) : null}
        {run.status === 'initialized' ? (
          <p className="notice-info">Waiting for the provider&apos;s signed webhook. Complete checkout in the provider sandbox. This run must not be marked verified before the webhook is delivered.</p>
        ) : null}
        {run.status === 'webhook_received' ? (
          <form action={verifyProviderSandboxTestAction}>
            <input type="hidden" name="test_run_id" value={run.id} />
            <button className="primary-button" type="submit">Verify with provider API</button>
          </form>
        ) : null}
        {run.status === 'verified' ? <p className="notice-success">Both provider-side transaction verification and signed webhook delivery are confirmed.</p> : null}
        {run.status === 'failed' ? <p className="notice-error">The provider test failed. Reference error code: {run.error_code || 'not supplied'}.</p> : null}
      </section>
    </>
  );
}
