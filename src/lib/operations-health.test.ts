import { describe, expect, it } from 'vitest';
import { classifyBackupHealth, classifyWorkerHealth } from './operations-health';

const now = Date.parse('2026-12-18T12:00:00.000Z');

describe('operational health classifications', () => {
  it('treats missing, stale, failing and recent workers differently', () => {
    expect(classifyWorkerHealth(null, now)).toBe('not_reporting');
    expect(classifyWorkerHealth({ last_seen_at: '2026-12-18T11:00:00.000Z', consecutive_failures: 0 }, now)).toBe('stale');
    expect(classifyWorkerHealth({ last_seen_at: '2026-12-18T11:59:00.000Z', consecutive_failures: 2 }, now)).toBe('failing');
    expect(classifyWorkerHealth({ last_seen_at: '2026-12-18T11:59:00.000Z', consecutive_failures: 0 }, now)).toBe('healthy');
  });

  it('distinguishes a completed archive from an actually restore-verified backup', () => {
    expect(classifyBackupHealth(null, now)).toBe('not_recorded');
    expect(classifyBackupHealth({ status:'failed',started_at:'2026-12-18T11:00:00.000Z',completed_at:null,restore_verified_at:null },now)).toBe('failed');
    expect(classifyBackupHealth({ status:'completed',started_at:'2026-12-18T11:00:00.000Z',completed_at:'2026-12-18T11:30:00.000Z',restore_verified_at:null },now)).toBe('needs_restore_test');
    expect(classifyBackupHealth({ status:'restore_verified',started_at:'2026-12-18T11:00:00.000Z',completed_at:'2026-12-18T11:30:00.000Z',restore_verified_at:'2026-12-18T11:45:00.000Z' },now)).toBe('restore_verified');
    expect(classifyBackupHealth({ status:'completed',started_at:'2026-12-10T11:00:00.000Z',completed_at:'2026-12-10T11:30:00.000Z',restore_verified_at:null },now)).toBe('stale');
  });
});
