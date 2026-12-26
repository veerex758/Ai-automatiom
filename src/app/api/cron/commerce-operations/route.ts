import { randomUUID, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type ClaimedJob = {
  id: string;
  workspace_id: string;
  job_type: 'reservation_recovery' | 'purchase_order_review' | 'replenishment_scan' | 'finance_integrity_check' | 'business_intelligence_scan';
  payload: Record<string, unknown>;
  attempts: number;
};

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  const header = request.headers.get('authorization') ?? '';
  const supplied = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!secret || !supplied) return false;
  const expected = Buffer.from(secret);
  const received = Buffer.from(supplied);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

function resultRow(data: unknown) {
  if (Array.isArray(data)) return (data[0] ?? {}) as Record<string, unknown>;
  return (data ?? {}) as Record<string, unknown>;
}

function errorCode(error: unknown) {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error ?? '').toLowerCase();
  if (message.includes('timeout') || message.includes('network')) return 'transient_network';
  if (message.includes('permission')) return 'permission_denied';
  if (message.includes('unbalanced')) return 'ledger_unbalanced';
  return 'worker_job_failed';
}

async function processJob(admin: ReturnType<typeof createCommerceAdminClient>, job: ClaimedJob) {
  switch (job.job_type) {
    case 'reservation_recovery': {
      const { data, error } = await admin.rpc('release_expired_commerce_inventory_reservations', { p_batch_size: 100 });
      if (error) throw error;
      return { reservation_recovery: resultRow(data) };
    }
    case 'purchase_order_review': {
      const { data, error } = await admin.rpc('mark_commerce_overdue_purchase_orders', { p_batch_size: 500 });
      if (error) throw error;
      return { overdue_purchase_orders: Number(data ?? 0) };
    }
    case 'replenishment_scan': {
      const { data, error } = await admin.rpc('scan_commerce_replenishment_notifications', {
        p_workspace_id: job.workspace_id
      });
      if (error) throw error;
      return { replenishment_notifications: Number(data ?? 0) };
    }
    case 'business_intelligence_scan': {
      const { data, error } = await admin.rpc('refresh_commerce_business_intelligence', {
        p_workspace_id: job.workspace_id
      });
      if (error) throw error;
      return { business_intelligence: resultRow(data) };
    }
    case 'finance_integrity_check': {
      const { data, error } = await admin.rpc('check_commerce_financial_integrity', {
        p_workspace_id: job.workspace_id
      });
      if (error) throw error;
      const row = resultRow(data);
      const unbalanced = Number(row.unbalanced_entries ?? 0);
      const orphaned = Number(row.orphaned_posted_entries ?? 0);
      if (unbalanced > 0 || orphaned > 0) {
        const key = 'finance-integrity:' + new Date().toISOString().slice(0, 10);
        const { error: notifyError } = await admin.from('commerce_operations_notifications').upsert({
          workspace_id: job.workspace_id,
          notification_key: key,
          severity: 'critical',
          title: 'Financial ledger integrity check failed',
          details: 'Unbalanced entries: ' + unbalanced + '; posted entries with incomplete lines: ' + orphaned
        }, { onConflict: 'workspace_id,notification_key', ignoreDuplicates: false });
        if (notifyError) throw notifyError;
        throw new Error('ledger_unbalanced');
      }
      return { unbalanced_entries: 0, orphaned_posted_entries: 0 };
    }
  }
}

export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, {
      status: 401,
      headers: { 'Cache-Control': 'no-store' }
    });
  }

  let admin: ReturnType<typeof createCommerceAdminClient>;
  try {
    admin = createCommerceAdminClient();
  } catch {
    return NextResponse.json({ error: 'Commerce operations credentials are unavailable.' }, {
      status: 503,
      headers: { 'Cache-Control': 'no-store' }
    });
  }

  const { error: enqueueError } = await admin.rpc('enqueue_due_commerce_automation_jobs', { p_batch_size: 100 });
  if (enqueueError) {
    return NextResponse.json({ error: 'Scheduled operations could not be enqueued.' }, {
      status: 503,
      headers: { 'Cache-Control': 'no-store' }
    });
  }

  const workerId = 'commerce-ops-' + randomUUID().replace(/-/g, '');
  const { data, error } = await admin.rpc('claim_commerce_operations_jobs', {
    p_worker_id: workerId,
    p_batch_size: 20
  });
  if (error) {
    return NextResponse.json({ error: 'Operations queue could not be claimed.' }, {
      status: 503,
      headers: { 'Cache-Control': 'no-store' }
    });
  }

  const jobs = (Array.isArray(data) ? data : []) as ClaimedJob[];
  let succeeded = 0;
  let retrying = 0;
  let deadLettered = 0;
  const outcomes: Array<{ id: string; status: string; detail?: Record<string, unknown> }> = [];

  for (const job of jobs) {
    try {
      const detail = await processJob(admin, job);
      const { data: completed, error: completeError } = await admin.rpc('complete_commerce_operations_job', {
        p_job_id: job.id,
        p_worker_id: workerId
      });
      if (completeError || completed !== true) throw completeError ?? new Error('job_lease_lost');
      succeeded += 1;
      outcomes.push({ id: job.id, status: 'succeeded', detail });
    } catch (jobError) {
      const { data: status, error: failError } = await admin.rpc('fail_commerce_operations_job', {
        p_job_id: job.id,
        p_worker_id: workerId,
        p_error_code: errorCode(jobError)
      });
      if (failError) {
        outcomes.push({ id: job.id, status: 'lease_or_failure_record_error' });
      } else if (status === 'dead_letter') {
        deadLettered += 1;
        outcomes.push({ id: job.id, status: 'dead_letter' });
      } else {
        retrying += 1;
        outcomes.push({ id: job.id, status: 'retry' });
      }
    }
  }

  return NextResponse.json({
    claimed: jobs.length,
    succeeded,
    retrying,
    dead_lettered: deadLettered,
    outcomes
  }, { headers: { 'Cache-Control': 'no-store' } });
}
