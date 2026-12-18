export type WorkerHealth = 'healthy' | 'failing' | 'stale' | 'not_reporting';
export type BackupHealth = 'restore_verified' | 'needs_restore_test' | 'stale' | 'failed' | 'not_recorded';

export function classifyWorkerHealth(
  heartbeat: { last_seen_at: string; consecutive_failures: number } | null | undefined,
  now = Date.now(),
  staleAfterMs = 5 * 60 * 1000
): WorkerHealth {
  if (!heartbeat) return 'not_reporting';
  const seen = new Date(heartbeat.last_seen_at).getTime();
  if (!Number.isFinite(seen) || now - seen > staleAfterMs || seen > now + 60_000) return 'stale';
  if (heartbeat.consecutive_failures > 0) return 'failing';
  return 'healthy';
}

export function classifyBackupHealth(
  backup: { status: string; started_at: string; completed_at: string | null; restore_verified_at: string | null } | null | undefined,
  now = Date.now(),
  staleAfterMs = 7 * 24 * 60 * 60 * 1000
): BackupHealth {
  if (!backup) return 'not_recorded';
  if (backup.status === 'failed') return 'failed';
  if (!backup.completed_at) return 'failed';
  const completed = new Date(backup.completed_at).getTime();
  if (!Number.isFinite(completed) || completed > now + 60_000 || now - completed > staleAfterMs) return 'stale';
  if (backup.status === 'restore_verified' && backup.restore_verified_at) return 'restore_verified';
  return 'needs_restore_test';
}
