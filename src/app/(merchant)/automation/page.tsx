import { redirect } from 'next/navigation';
import { acknowledgeOperationsNotificationAction, retryAutomationJobAction, setAutomationScheduleAction } from '@/app/actions/business-operations';
import { getMerchantContext } from '@/lib/merchant';
import { canReadAutomation } from '@/lib/merchant-permissions';

type Props = { searchParams: Promise<{ error?: string; saved?: string; retried?: string; acknowledged?: string }> };
type Schedule = { id: string; schedule_key: string; interval_minutes: number; is_active: boolean; next_run_at: string; last_run_at: string | null };
type Job = { id: string; job_type: string; status: string; attempts: number; max_attempts: number; scheduled_at: string; lease_owner: string | null; lease_expires_at: string | null; last_error_code: string | null; created_at: string };
type Notification = { id: string; notification_key: string; severity: string; title: string; details: string | null; created_at: string; acknowledged_at: string | null; acknowledged_by: string | null };

const SCHEDULE_NAMES: Record<string,string> = {
  reservation_recovery: 'Reservation recovery',
  purchase_order_review: 'Overdue purchase order review',
  replenishment_scan: 'Replenishment threshold scan',
  finance_integrity_check: 'Financial ledger integrity check',
  business_intelligence_scan: 'Business intelligence and demand forecast refresh'
};

export default async function AutomationPage({ searchParams }: Props) {
  const params = await searchParams;
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canReadAutomation(role)) redirect('/dashboard');

  const [scheduleResult, jobResult, notificationResult] = await Promise.all([
    supabase.from('commerce_automation_schedules')
      .select('id,schedule_key,interval_minutes,is_active,next_run_at,last_run_at')
      .eq('workspace_id',workspace.id).order('schedule_key'),
    supabase.from('commerce_operations_jobs')
      .select('id,job_type,status,attempts,max_attempts,scheduled_at,lease_owner,lease_expires_at,last_error_code,created_at')
      .eq('workspace_id',workspace.id).order('created_at',{ascending:false}).limit(100),
    supabase.from('commerce_operations_notifications')
      .select('id,notification_key,severity,title,details,created_at,acknowledged_at,acknowledged_by')
      .eq('workspace_id',workspace.id).order('created_at',{ascending:false}).limit(100)
  ]);

  const schedules=(scheduleResult.data??[]) as Schedule[];
  const jobs=(jobResult.data??[]) as Job[];
  const notifications=(notificationResult.data??[]) as Notification[];
  const canManage=role==='owner'||role==='admin'||role==='manager';

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">OPERATIONS CONTROL</p>
          <h1>Automation & job health</h1>
          <p className="muted">Workspace schedules, queue leases, retries, dead-letter recovery and operational notifications.</p>
        </div>
      </div>
      {params.saved?<p className="notice-success">Automation schedule updated.</p>:null}
      {params.retried?<p className="notice-success">Dead-letter job re-queued for processing.</p>:null}
      {params.acknowledged?<p className="notice-success">Operational alert acknowledged and added to the audit log.</p>:null}
      {params.error?<p className="notice-error">The automation control could not be updated.</p>:null}
      {scheduleResult.error||jobResult.error||notificationResult.error?<p className="notice-error">Automation status could not be loaded.</p>:null}

      <section className="surface-card">
        <div className="section-heading"><div><h2>Workspace schedules</h2><p className="muted">The database stores durable schedule state; the protected worker polls and enqueues due work.</p></div></div>
        <div className="invitation-list">
          {schedules.map((schedule)=>(
            <article className="invitation-row" key={schedule.id}>
              <div className="invitation-details">
                <strong>{SCHEDULE_NAMES[schedule.schedule_key]??schedule.schedule_key}</strong>
                <small>{schedule.interval_minutes} minute interval · {schedule.is_active?'active':'paused'}</small>
                <small>Next run: {new Date(schedule.next_run_at).toLocaleString()}</small>
                <small>Last run: {schedule.last_run_at?new Date(schedule.last_run_at).toLocaleString():'not run yet'}</small>
              </div>
              {canManage?(
                <form action={setAutomationScheduleAction}>
                  <input type="hidden" name="schedule_key" value={schedule.schedule_key}/>
                  <input type="hidden" name="active" value={schedule.is_active?'false':'true'}/>
                  <button className="table-action" type="submit">{schedule.is_active?'Pause':'Activate'}</button>
                </form>
              ):null}
            </article>
          ))}
        </div>
      </section>

      <section className="surface-card">
        <div className="section-heading"><div><h2>Operations queue</h2><p className="muted">Jobs are leased, retried with backoff and moved to dead letter after the configured attempt limit.</p></div></div>
        {jobs.length?(
          <div className="invitation-list">
            {jobs.map((job)=>(
              <article className="invitation-row" key={job.id}>
                <div className="invitation-details">
                  <strong>{SCHEDULE_NAMES[job.job_type]??job.job_type} · {job.status.replaceAll('_',' ')}</strong>
                  <small>Attempts {job.attempts}/{job.max_attempts} · scheduled {new Date(job.scheduled_at).toLocaleString()}</small>
                  {job.lease_owner?<small>Lease owner {job.lease_owner} · expires {job.lease_expires_at?new Date(job.lease_expires_at).toLocaleString():'unknown'}</small>:null}
                  {job.last_error_code?<small>Last failure code: {job.last_error_code}</small>:null}
                </div>
                {canManage&&job.status==='dead_letter'?(
                  <form action={retryAutomationJobAction}>
                    <input type="hidden" name="job_id" value={job.id}/>
                    <button className="table-action" type="submit">Retry job</button>
                  </form>
                ):null}
              </article>
            ))}
          </div>
        ):<div className="empty-state"><strong>No automation jobs yet</strong><p>When schedules become due, the worker will create durable jobs here.</p></div>}
      </section>

      <section className="surface-card">
        <div className="section-heading"><div><h2>Operational alerts</h2><p className="muted">Replenishment warnings and critical financial integrity alerts.</p></div></div>
        {notifications.length?(
          <div className="invitation-list">
            {notifications.map((notice)=>(
              <article className="invitation-row" key={notice.id}>
                <div className="invitation-details">
                  <strong>{notice.title}</strong>
                  <small>{notice.severity} · {new Date(notice.created_at).toLocaleString()}</small>
                  {notice.details?<small>{notice.details}</small>:null}
                  <small>{notice.acknowledged_at?'Acknowledged '+new Date(notice.acknowledged_at).toLocaleString():'Unacknowledged'}</small>
                </div>
                {canManage && !notice.acknowledged_at ? (
                  <form action={acknowledgeOperationsNotificationAction}>
                    <input type="hidden" name="notification_id" value={notice.id}/>
                    <button className="table-action" type="submit">Acknowledge</button>
                  </form>
                ) : null}
              </article>
            ))}
          </div>
        ):<div className="empty-state"><strong>No operational alerts</strong><p>Job failures and inventory threshold warnings will be listed here.</p></div>}
      </section>
    </>
  );
}
