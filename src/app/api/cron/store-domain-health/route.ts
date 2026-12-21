import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { inspectStoreDomainSsl } from '@/lib/store-domain-ssl';
import { createCommerceAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  const header = request.headers.get('authorization') ?? '';
  const supplied = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!secret || !supplied) return false;
  const expectedBytes = Buffer.from(secret);
  const suppliedBytes = Buffer.from(supplied);
  return expectedBytes.length === suppliedBytes.length && timingSafeEqual(expectedBytes, suppliedBytes);
}

/** Daily observation of the publicly served certificate; Vercel remains the
 * certificate issuer and renewal provider. This endpoint never edits DNS. */
export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }

  let admin;
  try {
    admin = createCommerceAdminClient();
  } catch {
    return NextResponse.json({ error: 'Commerce database credentials are unavailable.' }, { status: 503 });
  }

  const { data: domains, error } = await admin.from('commerce_store_domains')
    .select('id,domain')
    .eq('status', 'active')
    .order('ssl_last_checked_at', { ascending: true, nullsFirst: true })
    .limit(250);

  if (error) {
    return NextResponse.json({ error: 'Active custom domains could not be loaded.' }, { status: 503 });
  }

  const results: Array<{ id: string; status: string; error?: string }> = [];
  for (let index = 0; index < (domains ?? []).length; index += 25) {
    const batch = (domains ?? []).slice(index, index + 25);
    const batchResults = await Promise.all(batch.map(async domain => {
      const ssl = await inspectStoreDomainSsl(domain.domain);
      const { error: updateError } = await admin.from('commerce_store_domains').update({
        ssl_status: ssl.status,
        ssl_valid_from: ssl.validFrom,
        ssl_expires_at: ssl.expiresAt,
        ssl_fingerprint: ssl.fingerprint,
        ssl_last_checked_at: ssl.checkedAt,
        ssl_error_code: ssl.errorCode,
        updated_at: new Date().toISOString()
      }).eq('id', domain.id).eq('status', 'active');
      return updateError
        ? { id: domain.id, status: ssl.status, error: 'database_update_failed' }
        : { id: domain.id, status: ssl.status };
    }));
    results.push(...batchResults);
  }

  const summary = {
    checked: results.length,
    active: results.filter(item => item.status === 'active').length,
    expiring: results.filter(item => item.status === 'expiring').length,
    expired: results.filter(item => item.status === 'expired').length,
    errors: results.filter(item => item.status === 'error' || item.error).length
  };
  return NextResponse.json({ summary }, { headers: { 'Cache-Control': 'no-store' } });
}
