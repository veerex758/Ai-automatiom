import Link from 'next/link';
import { getMerchantContext } from '@/lib/merchant';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<Record<string,string | string[] | undefined>>;

export default async function BillingReturnPage({ searchParams }: { searchParams: SearchParams }) {
  const { supabase, workspace } = await getMerchantContext();
  const params = await searchParams;
  const reference = typeof params.reference === 'string' ? params.reference : '';
  const validReference = /^commerce_sub_[0-9a-f]{32}$/.test(reference);
  const { data } = validReference
    ? await supabase.from('commerce_subscription_payment_attempts')
        .select('status,reconciliation_status,provider,created_at')
        .eq('workspace_id',workspace.id)
        .eq('provider_reference',reference)
        .maybeSingle()
    : { data: null };
  const status = data?.status === 'succeeded' ? 'succeeded'
    : data?.status === 'failed' ? 'failed' : 'pending';

  return (
    <section className="surface-card">
      <p className="eyebrow">BILLING PAYMENT</p>
      <h1>{status === 'succeeded' ? 'Payment verified' : status === 'failed' ? 'Payment not completed' : 'Payment verification pending'}</h1>
      {status === 'succeeded' ? (
        <p>Your provider payment has been verified and your subscription is active.</p>
      ) : status === 'failed' ? (
        <p>The provider reported that the payment did not complete. You can retry from Billing.</p>
      ) : (
        <p>We have not yet verified this payment. Do not pay again while the same reference is pending. The secure worker checks the provider directly and updates the subscription when the transaction is confirmed.</p>
      )}
      {data?.provider ? <p className="muted">Provider: {data.provider} · Attempt created: {data.created_at}</p> : null}
      <Link href="/billing" className="primary-button">Return to billing</Link>
    </section>
  );
}
