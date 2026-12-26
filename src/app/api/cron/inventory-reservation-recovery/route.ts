import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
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

/**
 * Releases only expired orders whose payment attempts are terminal.
 * Ambiguous provider outcomes remain reserved for reconciliation.
 */
export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, {
      status: 401,
      headers: { 'Cache-Control': 'no-store' }
    });
  }

  let admin;
  try {
    admin = createCommerceAdminClient();
  } catch {
    return NextResponse.json({ error: 'Commerce database credentials are unavailable.' }, {
      status: 503,
      headers: { 'Cache-Control': 'no-store' }
    });
  }

  const { data, error } = await admin.rpc('release_expired_commerce_inventory_reservations', {
    p_batch_size: 100
  });
  if (error) {
    return NextResponse.json({ error: 'Inventory reservation recovery failed.' }, {
      status: 503,
      headers: { 'Cache-Control': 'no-store' }
    });
  }

  const result = Array.isArray(data) ? data[0] : data;
  return NextResponse.json({
    released_count: Number(result?.released_count ?? 0),
    review_count: Number(result?.review_count ?? 0)
  }, { headers: { 'Cache-Control': 'no-store' } });
}
