import { NextResponse } from 'next/server';
import { getMerchantContext } from '@/lib/merchant';
import { canManageStores } from '@/lib/merchant-permissions';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import {
  COMMERCE_WEBHOOK_EVENTS,
  createCommerceWebhookSecret,
  encryptCommerceWebhookSecret,
  normalizeWebhookUrl,
  parseCommerceWebhookEvents
} from '@/lib/outbound-webhooks';

export const dynamic = 'force-dynamic';

async function getContext() {
  const merchant = await getMerchantContext();
  if (!canManageStores(merchant.role)) return { denied: true as const };
  try { return { denied: false as const, merchant, admin: createCommerceAdminClient() }; }
  catch { return { unavailable: true as const }; }
}

function sameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}

async function readBody(request: Request) {
  const raw = await request.text();
  if (raw.length > 8192) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

export async function GET() {
  const auth = await getContext();
  if ('denied' in auth && auth.denied) return NextResponse.json({ error: 'Only workspace owners and admins can manage webhook endpoints.' }, { status: 403 });
  if ('unavailable' in auth) return NextResponse.json({ error: 'Commerce server configuration is unavailable.' }, { status: 503 });

  const { data, error } = await auth.admin.from('commerce_webhook_endpoints')
    .select('id,label,url,event_types,is_active,created_at,updated_at,disabled_at')
    .eq('workspace_id', auth.merchant.workspace.id)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return NextResponse.json({ error: 'Webhook endpoints are unavailable. Apply the outbound-webhook migration first.' }, { status: 503 });
  return NextResponse.json({ data: data ?? [], supported_events: COMMERCE_WEBHOOK_EVENTS }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Cross-origin webhook configuration requests are not allowed.' }, { status: 403 });
  const auth = await getContext();
  if ('denied' in auth && auth.denied) return NextResponse.json({ error: 'Only workspace owners and admins can manage webhook endpoints.' }, { status: 403 });
  if ('unavailable' in auth) return NextResponse.json({ error: 'Commerce server configuration is unavailable.' }, { status: 503 });

  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: 'A valid request body is required.' }, { status: 400 });
  const action = typeof body.action === 'string' ? body.action : 'create';
  const workspaceId = auth.merchant.workspace.id;

  if (action === 'create') {
    const label = typeof body.label === 'string' ? body.label.trim() : '';
    const url = normalizeWebhookUrl(typeof body.url === 'string' ? body.url : '');
    const eventTypes = parseCommerceWebhookEvents(body.event_types);
    if (label.length < 2 || label.length > 80 || !url || !eventTypes) {
      return NextResponse.json({ error: 'Provide a name, a public HTTPS URL, and one or more supported event types.' }, { status: 400 });
    }
    const encryptionKey = process.env.COMMERCE_WEBHOOK_ENCRYPTION_KEY;
    if (!encryptionKey) return NextResponse.json({ error: 'Webhook secret encryption is not configured in this server environment.' }, { status: 503 });

    const { count, error: countError } = await auth.admin.from('commerce_webhook_endpoints')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId);
    if (countError) return NextResponse.json({ error: 'Webhook endpoint limits could not be checked.' }, { status: 503 });
    if ((count ?? 0) >= 20) return NextResponse.json({ error: 'A workspace can create up to twenty webhook endpoints.' }, { status: 409 });

    const secret = createCommerceWebhookSecret();
    let encrypted: ReturnType<typeof encryptCommerceWebhookSecret>;
    try { encrypted = encryptCommerceWebhookSecret(secret, encryptionKey); }
    catch { return NextResponse.json({ error: 'Webhook secret encryption configuration is invalid.' }, { status: 503 }); }

    // New endpoints start disabled until an owner enables delivery for the target system.
    const { data, error } = await auth.admin.from('commerce_webhook_endpoints').insert({
      workspace_id: workspaceId,
      label,
      url,
      event_types: eventTypes,
      is_active: false,
      secret_ciphertext: encrypted.ciphertext,
      secret_iv: encrypted.iv,
      secret_auth_tag: encrypted.authTag,
      created_by: auth.merchant.user.id
    }).select('id,label,url,event_types,is_active,created_at,updated_at,disabled_at').single();

    if (error || !data) return NextResponse.json({ error: 'The webhook endpoint could not be saved.' }, { status: 503 });
    const { error: auditError } = await auth.admin.from('commerce_audit_logs').insert({
      workspace_id: workspaceId,
      actor_user_id: auth.merchant.user.id,
      action: 'webhook_endpoint.created',
      entity_type: 'webhook_endpoint',
      entity_id: data.id,
      metadata: { event_types: eventTypes, host: new URL(url).hostname }
    });
    if (auditError) {
      await auth.admin.from('commerce_webhook_endpoints').delete().eq('id', data.id).eq('workspace_id', workspaceId);
      return NextResponse.json({ error: 'The endpoint was not saved because its audit record could not be written.' }, { status: 503 });
    }
    return NextResponse.json({
      data,
      secret,
      message: 'Endpoint created disabled. Copy the signing secret now; it will not be shown again. Enable the endpoint after you store the secret securely.'
    }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }

  const id = typeof body.id === 'string' ? body.id : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: 'A valid webhook endpoint ID is required.' }, { status: 400 });
  }
  if (action === 'enable' || action === 'disable') {
    const isActive = action === 'enable';
    const { data, error } = await auth.admin.from('commerce_webhook_endpoints')
      .update({ is_active: isActive, disabled_at: isActive ? null : new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', id).eq('workspace_id', workspaceId)
      .select('id,label,url,event_types,is_active,created_at,updated_at,disabled_at').maybeSingle();
    if (error || !data) return NextResponse.json({ error: 'The endpoint state could not be changed.' }, { status: 503 });
    const { error: auditError } = await auth.admin.from('commerce_audit_logs').insert({
      workspace_id: workspaceId,
      actor_user_id: auth.merchant.user.id,
      action: isActive ? 'webhook_endpoint.enabled' : 'webhook_endpoint.disabled',
      entity_type: 'webhook_endpoint',
      entity_id: id,
      metadata: {}
    });
    if (auditError) return NextResponse.json({ error: 'The endpoint state changed, but the audit record failed. Contact support.' }, { status: 503 });
    return NextResponse.json({ data }, { headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({ error: 'Unknown webhook endpoint action.' }, { status: 400 });
}
