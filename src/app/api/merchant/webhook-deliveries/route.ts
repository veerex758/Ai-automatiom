import { NextResponse } from 'next/server';
import { getMerchantContext } from '@/lib/merchant';
import { canManageStores } from '@/lib/merchant-permissions';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageStores(role)) return NextResponse.json({ error: 'Only workspace owners and admins can inspect webhook deliveries.' }, { status: 403 });
  const params = new URL(request.url).searchParams;
  const endpointId = params.get('endpoint_id');
  const limitValue = Number(params.get('limit') ?? 50);
  const limit = Number.isInteger(limitValue) ? Math.min(100, Math.max(1, limitValue)) : 50;
  let query = supabase.from('commerce_outbound_webhook_deliveries')
    .select('id,endpoint_id,event_key,event_type,status,attempt_count,next_attempt_at,last_http_status,last_error_code,delivered_at,created_at,updated_at')
    .eq('workspace_id', workspace.id)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (endpointId) query = query.eq('endpoint_id', endpointId);
  const { data, error } = await query;
  if (error) return NextResponse.json({ error: 'Webhook delivery history is unavailable.' }, { status: 503 });
  return NextResponse.json({ data: data ?? [] }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageStores(role)) return NextResponse.json({ error: 'Only workspace owners and admins can retry webhook deliveries.' }, { status: 403 });
  const body = await request.json().catch(() => null) as { id?: unknown } | null;
  const id = typeof body?.id === 'string' ? body.id : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: 'A valid delivery ID is required.' }, { status: 400 });
  }
  const { data, error } = await supabase.rpc('retry_commerce_outbound_webhook_delivery', {
    p_workspace_id: workspace.id,
    p_delivery_id: id
  });
  if (error || data !== true) return NextResponse.json({ error: 'Only a dead-lettered delivery can be replayed.' }, { status: 409 });
  return NextResponse.json({ data: { id, status: 'queued' } });
}
