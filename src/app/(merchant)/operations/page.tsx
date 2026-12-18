import { getMerchantContext } from '@/lib/merchant';
import { canManageStores } from '@/lib/merchant-permissions';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { classifyBackupHealth, classifyWorkerHealth } from '@/lib/operations-health';
import { isPlatformOperator } from '@/lib/platform-operations-access';

export const dynamic = 'force-dynamic';


function statusLabel(value: string) {
  return value.replaceAll('_', ' ');
}

export default async function OperationsPage() {
  const { user, role } = await getMerchantContext();
  if (!canManageStores(role) || !isPlatformOperator(user.id)) {
    return <section className="surface-card"><h1>Platform operations</h1><p className="muted">This area is restricted to explicitly allowlisted platform operators.</p></section>;
  }

  let setupError = '';
  let workers: Array<{worker_name:string;last_seen_at:string;last_success_at:string|null;last_failure_at:string|null;consecutive_failures:number;last_duration_ms:number|null;last_error_code:string|null}> = [];
  let backups: Array<{id:string;run_id:string;status:string;artifact_uri:string|null;sha256:string|null;size_bytes:number|null;storage_object_count:number;storage_bytes:number;storage_buckets:string[];started_at:string;completed_at:string|null;restore_verified_at:string|null;restore_target_label:string|null;error_code:string|null}> = [];
  let queuePending = 0;
  let queueDead = 0;
  let refundReconciliation = 0;
  let paymentUnprocessed = 0;

  try {
    const admin = createCommerceAdminClient();
    const [workerResult,backupResult,queueResult,deadResult,refundResult,paymentResult] = await Promise.all([
      admin.from('commerce_worker_heartbeats').select('worker_name,last_seen_at,last_success_at,last_failure_at,consecutive_failures,last_duration_ms,last_error_code').order('worker_name'),
      admin.from('commerce_backup_runs').select('id,run_id,status,artifact_uri,sha256,size_bytes,storage_object_count,storage_bytes,storage_buckets,started_at,completed_at,restore_verified_at,restore_target_label,error_code').order('started_at',{ascending:false}).limit(10),
      admin.from('commerce_outbound_webhook_deliveries').select('id',{count:'exact',head:true}).in('status',['queued','retry','delivering']),
      admin.from('commerce_outbound_webhook_deliveries').select('id',{count:'exact',head:true}).eq('status','dead_letter'),
      admin.from('commerce_refund_requests').select('id',{count:'exact',head:true}).in('status',['needs_attention','needs_reconciliation']),
      admin.from('commerce_payment_webhook_events').select('id',{count:'exact',head:true}).is('processed_at',null)
    ]);
    const errors = [workerResult.error,backupResult.error,queueResult.error,deadResult.error,refundResult.error,paymentResult.error].filter(Boolean);
    if (errors.length) setupError = 'The operations telemetry migration or one of the commerce queue tables is not available in this database.';
    workers = (workerResult.data ?? []) as typeof workers;
    backups = (backupResult.data ?? []) as typeof backups;
    queuePending = queueResult.count ?? 0;
    queueDead = deadResult.count ?? 0;
    refundReconciliation = refundResult.count ?? 0;
    paymentUnprocessed = paymentResult.count ?? 0;
  } catch {
    setupError = 'Commerce server credentials are not configured for platform operations.';
  }

  const latestBackup = backups[0] ?? null;
  const backupHealth = classifyBackupHealth(latestBackup);
  const workerDefinitions = [
    { id:'payment-webhook', label:'Payments, reconciliation and courier worker' },
    { id:'outbound-webhooks', label:'Outbound webhook delivery worker' }
  ];

  return <>
    <div className="page-heading"><div><p className="eyebrow">PLATFORM OPERATIONS</p><h1>Operations &amp; reliability</h1><p className="muted">Worker freshness, delivery backlogs, refund exceptions and backup evidence.</p></div></div>
    {setupError?<p className="notice-error">{setupError}</p>:null}
    <div className="operations-grid">
      {workerDefinitions.map(item=>{
        const row=workers.find(worker=>worker.worker_name===item.id);
        const health=classifyWorkerHealth(row);
        return <section className="surface-card operations-card" key={item.id}>
          <div className="section-heading"><div><h2>{item.label}</h2><small>{row?.last_seen_at?new Date(row.last_seen_at).toLocaleString():'No heartbeat recorded'}</small></div>
            <span className={'status-pill status-'+health}>{statusLabel(health)}</span>
          </div>
          <p className="muted">{row?row.consecutive_failures+' consecutive failures · '+(row.last_duration_ms??'—')+' ms last run':'Worker not configured or not yet run.'}</p>
          {row?.last_error_code?<small className="notice-error">{row.last_error_code}</small>:null}
        </section>;
      })}
      <section className="surface-card operations-card">
        <div className="section-heading"><div><h2>Outbound webhooks</h2><small>Pending, retrying or leased delivery rows</small></div><strong className="operations-metric">{queuePending}</strong></div>
        <p className="muted">{queueDead} dead-lettered deliveries require operator review or manual replay.</p>
      </section>
      <section className="surface-card operations-card">
        <div className="section-heading"><div><h2>Payment webhooks</h2><small>Received but not fully processed</small></div><strong className="operations-metric">{paymentUnprocessed}</strong></div>
        <p className="muted">A persistent non-zero count may indicate missing provider verification or an unhealthy worker.</p>
      </section>
      <section className="surface-card operations-card">
        <div className="section-heading"><div><h2>Refund exceptions</h2><small>Needs attention or reconciliation</small></div><strong className="operations-metric">{refundReconciliation}</strong></div>
        <p className="muted">Do not resubmit ambiguous refunds until the provider outcome is checked.</p>
      </section>
      <section className="surface-card operations-card">
        <div className="section-heading"><div><h2>Backup posture</h2><small>{latestBackup?.completed_at?new Date(latestBackup.completed_at).toLocaleString():'No completed backup record'}</small></div>
          <span className={'status-pill status-'+backupHealth}>{statusLabel(backupHealth)}</span>
        </div>
        {latestBackup?<><p className="muted">Run {latestBackup.run_id} · {latestBackup.size_bytes?Math.round(latestBackup.size_bytes/1024/1024)+' MiB encrypted archive':'size unavailable'}</p><p className="muted">{latestBackup.storage_object_count} media objects · {Math.round((latestBackup.storage_bytes??0)/1024/1024)} MiB · {(latestBackup.storage_buckets??[]).join(', ')}</p>
          <small>{latestBackup.restore_verified_at?'Restore verified against '+(latestBackup.restore_target_label??'isolated target'):'Archive completion alone is not restore verification.'}</small>
          {latestBackup.sha256?<code className="operations-checksum">{latestBackup.sha256}</code>:null}
        </>:<p className="muted">No backup has been recorded. Configure the protected manual backup workflow before relying on this panel.</p>}
      </section>
    </div>
    <section className="surface-card">
      <div className="section-heading"><div><h2>Recent backup runs</h2><p className="muted">Backup status and restore drills are tracked separately.</p></div></div>
      {backups.length?<div className="table-wrap"><table><thead><tr><th>Run</th><th>Status</th><th>Started</th><th>Completed</th><th>Restore test</th><th>Checksum</th></tr></thead><tbody>
        {backups.map(item=><tr key={item.id}><td><code>{item.run_id}</code></td><td><span className={'status-pill status-'+item.status}>{statusLabel(item.status)}</span></td><td>{new Date(item.started_at).toLocaleString()}</td><td>{item.completed_at?new Date(item.completed_at).toLocaleString():'—'}</td><td>{item.restore_verified_at?new Date(item.restore_verified_at).toLocaleString():'Not verified'}</td><td>{item.sha256?<code>{item.sha256.slice(0,16)}…</code>:'—'}</td></tr>)}
      </tbody></table></div>:<div className="empty-state"><strong>No backup records</strong><p>The manual workflow must complete successfully before records appear here.</p></div>}
    </section>
  </>;
}
