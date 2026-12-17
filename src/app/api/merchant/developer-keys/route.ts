import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { getMerchantContext } from '@/lib/merchant';
import { canManageStores } from '@/lib/merchant-permissions';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { createDeveloperApiCredential, parseDeveloperApiScopes } from '@/lib/developer-api';

export const dynamic = 'force-dynamic';

type KeyRecord = {
  id: string;
  label: string;
  key_prefix: string;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
  expires_at: string;
  revoked_at: string | null;
};

async function getAuthorizedContext() {
  const context = await getMerchantContext();
  if (!canManageStores(context.role)) return { denied: true as const };
  try {
    return { denied: false as const, context, admin: createCommerceAdminClient() };
  } catch {
    return { unavailable: true as const };
  }
}

export async function GET() {
  const auth = await getAuthorizedContext();
  if ('denied' in auth && auth.denied) return NextResponse.json({ error: 'Only workspace owners and admins can manage API keys.' }, { status: 403 });
  if ('unavailable' in auth) return NextResponse.json({ error: 'Commerce server credentials are not configured.' }, { status: 503 });

  const { data, error } = await auth.admin
    .from('commerce_api_keys')
    .select('id,label,key_prefix,scopes,created_at,last_used_at,expires_at,revoked_at')
    .eq('workspace_id', auth.context.workspace.id)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) return NextResponse.json({ error: 'Developer API storage is unavailable. Apply the developer API database migration first.' }, { status: 503 });
  return NextResponse.json({ data: (data ?? []) as KeyRecord[] }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const auth = await getAuthorizedContext();
  if ('denied' in auth && auth.denied) return NextResponse.json({ error: 'Only workspace owners and admins can create API keys.' }, { status: 403 });
  if ('unavailable' in auth) return NextResponse.json({ error: 'Commerce server credentials are not configured.' }, { status: 503 });

  const body = await request.json().catch(() => null) as { label?: unknown; scopes?: unknown; expires_in_days?: unknown } | null;
  const label = typeof body?.label === 'string' ? body.label.trim() : '';
  const scopes = parseDeveloperApiScopes(body?.scopes);
  const expiresInDays = body?.expires_in_days === undefined ? 90 : Number(body.expires_in_days);
  if (label.length < 2 || label.length > 80 || !scopes
    || !Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365) {
    return NextResponse.json({ error: 'Provide a key name, one or more supported read scopes, and an expiry between 1 and 365 days.' }, { status: 400 });
  }

  const { count, error: countError } = await auth.admin
    .from('commerce_api_keys')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', auth.context.workspace.id)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString());
  if (countError) return NextResponse.json({ error: 'API key limits could not be checked.' }, { status: 503 });
  if ((count ?? 0) >= 10) return NextResponse.json({ error: 'A workspace may have at most ten active API keys.' }, { status: 409 });

  const credential = createDeveloperApiCredential();
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + expiresInDays * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await auth.admin
    .from('commerce_api_keys')
    .insert({
      workspace_id: auth.context.workspace.id,
      label,
      key_prefix: credential.keyPrefix,
      key_hash: credential.keyHash,
      scopes,
      created_by: auth.context.user.id,
      expires_at: expiresAt
    })
    .select('id,label,key_prefix,scopes,created_at,last_used_at,expires_at,revoked_at')
    .single();

  if (error || !data) return NextResponse.json({ error: 'The API credential could not be created.' }, { status: 503 });

  const { error: auditError } = await auth.admin.from('commerce_audit_logs').insert({
    workspace_id: auth.context.workspace.id,
    actor_user_id: auth.context.user.id,
    action: 'developer_api_key.created',
    entity_type: 'developer_api_key',
    entity_id: data.id,
    metadata: { key_prefix: credential.keyPrefix, scopes, expires_at: expiresAt }
  });

  if (auditError) {
    await auth.admin.from('commerce_api_keys').update({ revoked_at: new Date().toISOString() }).eq('id', data.id);
    return NextResponse.json({ error: 'The API key was not activated because its audit record could not be saved.' }, { status: 503 });
  }

  return NextResponse.json({ data, secret: credential.token }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}

export async function DELETE(request: Request) {
  const auth = await getAuthorizedContext();
  if ('denied' in auth && auth.denied) return NextResponse.json({ error: 'Only workspace owners and admins can revoke API keys.' }, { status: 403 });
  if ('unavailable' in auth) return NextResponse.json({ error: 'Commerce server credentials are not configured.' }, { status: 503 });

  const body = await request.json().catch(() => null) as { id?: unknown } | null;
  const id = typeof body?.id === 'string' ? body.id : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: 'A valid API key ID is required.' }, { status: 400 });
  }

  const revokedAt = new Date().toISOString();
  const { data, error } = await auth.admin.from('commerce_api_keys')
    .update({ revoked_at: revokedAt })
    .eq('id', id)
    .eq('workspace_id', auth.context.workspace.id)
    .is('revoked_at', null)
    .select('id')
    .maybeSingle();

  if (error) return NextResponse.json({ error: 'The API key could not be revoked.' }, { status: 503 });
  if (!data) return NextResponse.json({ error: 'The API key is already revoked or does not exist in this workspace.' }, { status: 404 });

  const { error: auditError } = await auth.admin.from('commerce_audit_logs').insert({
    workspace_id: auth.context.workspace.id,
    actor_user_id: auth.context.user.id,
    action: 'developer_api_key.revoked',
    entity_type: 'developer_api_key',
    entity_id: data.id,
    metadata: {}
  });
  if (auditError) return NextResponse.json({ error: 'The key is revoked, but its audit record could not be saved. Contact support before creating a replacement.' }, { status: 503 });

  return NextResponse.json({ data: { id: data.id, revoked_at: revokedAt } }, { headers: { 'Cache-Control': 'no-store' } });
}
