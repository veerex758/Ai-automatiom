import { createHmac } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getMerchantContext } from '@/lib/merchant';
import { canManageStores } from '@/lib/merchant-permissions';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import {
  buildWhatsAppGraphUrl,
  encryptWhatsAppAccessToken,
  readWhatsAppGraphConfig
} from '@/lib/whatsapp/cloud-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function sameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch { return false; }
}

function isProviderId(value: unknown) {
  return typeof value === 'string' && /^[0-9]{5,40}$/.test(value);
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const raw = await request.text();
    if (raw.length > 9000) return null;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

export async function GET() {
  const context = await getMerchantContext();
  if (!canManageStores(context.role)) return NextResponse.json({ error: 'Only owners and admins can manage the WhatsApp connection.' }, { status: 403 });
  const { data, error } = await context.supabase.from('commerce_whatsapp_integrations')
    .select('workspace_id,waba_id,phone_number_id,display_phone_number,verified_name,status,last_verified_at,created_at,updated_at')
    .eq('workspace_id', context.workspace.id)
    .maybeSingle();
  if (error) return NextResponse.json({ error: 'WhatsApp integration storage is unavailable. Apply the WhatsApp migration first.' }, { status: 503 });
  return NextResponse.json({ integration: data ?? null }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Cross-origin WhatsApp connection requests are not allowed.' }, { status: 403 });
  const context = await getMerchantContext();
  if (!canManageStores(context.role)) return NextResponse.json({ error: 'Only workspace owners and admins can connect WhatsApp Business.' }, { status: 403 });

  const body = await readBody(request);
  if (!body || !isProviderId(body.waba_id) || !isProviderId(body.phone_number_id)
    || typeof body.access_token !== 'string' || body.access_token.length < 20 || body.access_token.length > 4096) {
    return NextResponse.json({ error: 'Provide a valid WhatsApp Business Account ID, phone-number ID and access token.' }, { status: 400 });
  }

  const config = readWhatsAppGraphConfig();
  const appSecret = process.env.COMMERCE_WHATSAPP_APP_SECRET;
  const verifyToken = process.env.COMMERCE_WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  if (!config || !appSecret || !verifyToken || verifyToken.length < 24) {
    return NextResponse.json({ error: 'WhatsApp Cloud API is not fully configured. Configure the Graph version, webhook app secret, a strong webhook verification token and 32-byte encryption key.' }, { status: 503 });
  }

  const wabaId = body.waba_id as string;
  const phoneNumberId = body.phone_number_id as string;
  const accessToken = body.access_token as string;
  const appSecretProof = createHmac('sha256', appSecret).update(accessToken).digest('hex');
  let verified: Record<string, unknown>;
  try {
    const phoneUrl = new URL(buildWhatsAppGraphUrl(config.version,
      `${phoneNumberId}?fields=id,display_phone_number,verified_name`));
    phoneUrl.searchParams.set('appsecret_proof', appSecretProof);
    const response = await fetch(phoneUrl, {
      headers: { Authorization: 'Bearer ' + accessToken },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(15000)
    });
    const result: unknown = await response.json().catch(() => null);
    if (!response.ok || !result || typeof result !== 'object' || Array.isArray(result)) {
      return NextResponse.json({ error: 'Meta could not verify this phone-number ID and access token. Check the WhatsApp Business account and required permissions.' }, { status: 502 });
    }
    verified = result as Record<string, unknown>;
    if (verified.id !== phoneNumberId || typeof verified.display_phone_number !== 'string') {
      return NextResponse.json({ error: 'The supplied phone-number ID does not match the verified Meta business number.' }, { status: 422 });
    }

    const subscriptionUrl = new URL(buildWhatsAppGraphUrl(config.version, `${wabaId}/subscribed_apps`));
    subscriptionUrl.searchParams.set('appsecret_proof', appSecretProof);
    const subscription = await fetch(subscriptionUrl, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + accessToken },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(15000)
    });
    const subscriptionResult: unknown = await subscription.json().catch(() => null);
    if (!subscription.ok || !subscriptionResult || typeof subscriptionResult !== 'object'
      || (subscriptionResult as Record<string, unknown>).success !== true) {
      return NextResponse.json({ error: 'Meta verified the phone number but could not subscribe this app to the WhatsApp Business Account webhook. Check WABA permissions and app subscriptions.' }, { status: 502 });
    }
  } catch {
    return NextResponse.json({ error: 'Meta could not be reached to verify the WhatsApp Business connection.' }, { status: 502 });
  }

  let admin;
  try { admin = createCommerceAdminClient(); }
  catch { return NextResponse.json({ error: 'Commerce server credentials are not configured for WhatsApp integration.' }, { status: 503 }); }

  const encrypted = encryptWhatsAppAccessToken(accessToken, config.encryptionKey, context.workspace.id, phoneNumberId);
  const { error: saveError } = await admin.from('commerce_whatsapp_integrations').upsert({
    workspace_id: context.workspace.id,
    waba_id: wabaId,
    phone_number_id: phoneNumberId,
    display_phone_number: verified.display_phone_number,
    verified_name: typeof verified.verified_name === 'string' ? verified.verified_name.slice(0, 120) : null,
    access_token_ciphertext: encrypted.ciphertext,
    access_token_iv: encrypted.iv,
    access_token_tag: encrypted.tag,
    status: 'active',
    last_verified_at: new Date().toISOString(),
    connected_by: context.user.id,
    updated_at: new Date().toISOString()
  }, { onConflict: 'workspace_id' });
  if (saveError) {
    return NextResponse.json({ error: saveError.code === '23505'
      ? 'This Meta phone number is already connected to another Commerce workspace.'
      : 'The verified WhatsApp connection could not be saved.' }, { status: saveError.code === '23505' ? 409 : 503 });
  }

  const { error: socialChannelError } = await admin.rpc('sync_commerce_social_whatsapp_channel', {
    p_workspace_id: context.workspace.id
  });
  if (socialChannelError) {
    return NextResponse.json({
      error: 'Meta connection was verified and encrypted, but the unified social channel could not be synchronized. Do not reconnect; review the integration status.'
    }, { status: 503 });
  }

  await admin.from('commerce_audit_logs').insert({
    workspace_id: context.workspace.id,
    actor_user_id: context.user.id,
    action: 'whatsapp.integration_connected',
    entity_type: 'whatsapp_integration',
    entity_id: null,
    metadata: { waba_id: wabaId, phone_number_id: phoneNumberId }
  });

  return NextResponse.json({
    integration: {
      waba_id: wabaId,
      phone_number_id: phoneNumberId,
      display_phone_number: verified.display_phone_number,
      verified_name: verified.verified_name ?? null,
      status: 'active'
    }
  }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Cross-origin WhatsApp disconnect requests are not allowed.' }, { status: 403 });
  const context = await getMerchantContext();
  if (!canManageStores(context.role)) return NextResponse.json({ error: 'Only workspace owners and admins can disconnect WhatsApp Business.' }, { status: 403 });
  let admin;
  try { admin = createCommerceAdminClient(); }
  catch { return NextResponse.json({ error: 'Commerce server credentials are not configured.' }, { status: 503 }); }

  const { data: existing, error: lookupError } = await admin.from('commerce_whatsapp_integrations')
    .select('waba_id,phone_number_id')
    .eq('workspace_id', context.workspace.id)
    .maybeSingle();
  if (lookupError) return NextResponse.json({ error: 'The WhatsApp connection could not be loaded.' }, { status: 503 });
  if (!existing) return NextResponse.json({ integration: null });

  const { error } = await admin.from('commerce_whatsapp_integrations').delete().eq('workspace_id', context.workspace.id);
  if (error) return NextResponse.json({ error: 'The WhatsApp connection could not be disconnected.' }, { status: 503 });
  const { error: socialDisconnectError } = await admin.rpc('sync_commerce_social_whatsapp_channel', {
    p_workspace_id: context.workspace.id
  });
  if (socialDisconnectError) {
    return NextResponse.json({ error: 'WhatsApp was disconnected, but Social Commerce channel status could not be updated.' }, { status: 503 });
  }
  await admin.from('commerce_audit_logs').insert({
    workspace_id: context.workspace.id, actor_user_id: context.user.id,
    action: 'whatsapp.integration_disconnected', entity_type: 'whatsapp_integration', entity_id: null,
    metadata: { waba_id: existing.waba_id, phone_number_id: existing.phone_number_id }
  });
  return NextResponse.json({ integration: null }, { headers: { 'Cache-Control': 'no-store' } });
}
