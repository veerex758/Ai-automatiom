import { createHmac, randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getMerchantContext } from '@/lib/merchant';
import { canAccessCrm } from '@/lib/merchant-permissions';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import {
  buildWhatsAppGraphUrl,
  decryptWhatsAppAccessToken,
  readWhatsAppGraphConfig,
  toWhatsAppRecipient
} from '@/lib/whatsapp/cloud-api';
import { evaluateWhatsAppSendPolicy, type WhatsAppPurpose } from '@/lib/whatsapp/send-policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function sameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch { return false; }
}
async function readBody(request: Request): Promise<JsonRecord | null> {
  try {
    const raw = await request.text();
    if (raw.length > 8000) return null;
    const value: unknown = JSON.parse(raw);
    return isRecord(value) ? value : null;
  } catch { return null; }
}
function validateParameters(value: unknown): Array<{ type: 'text'; text: string }> | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 10) return null;
  const result: Array<{ type: 'text'; text: string }> = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.text !== 'string' || entry.text.trim().length < 1 || entry.text.length > 255) return null;
    result.push({ type: 'text', text: entry.text.trim() });
  }
  return result;
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Cross-origin WhatsApp send requests are not allowed.' }, { status: 403 });
  const context = await getMerchantContext();
  if (!canAccessCrm(context.role)) return NextResponse.json({ error: 'Your role cannot reply to customer conversations.' }, { status: 403 });

  const body = await readBody(request);
  if (!body || typeof body.contact_id !== 'string' || !UUID.test(body.contact_id)
    || !['service','order_update','marketing'].includes(String(body.purpose))
    || typeof body.idempotency_key !== 'string' || !UUID.test(body.idempotency_key)) {
    return NextResponse.json({ error: 'Provide a contact, message purpose and unique idempotency key.' }, { status: 400 });
  }

  const purpose = body.purpose as WhatsAppPurpose;
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  const templateName = typeof body.template_name === 'string' ? body.template_name.trim() : '';
  const language = typeof body.language === 'string' ? body.language.trim() : 'en';
  const parameters = validateParameters(body.template_parameters);
  if (parameters === null || text.length > 4096
    || (templateName && !/^[a-z0-9_]{1,512}$/i.test(templateName))
    || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language)
    || (!templateName && (text.length < 1 || parameters.length > 0))
    || (templateName && text.length > 0)) {
    return NextResponse.json({ error: 'Provide either a text message or an approved template and valid template parameters.' }, { status: 400 });
  }

  let admin;
  try { admin = createCommerceAdminClient(); }
  catch { return NextResponse.json({ error: 'Commerce server credentials are unavailable.' }, { status: 503 }); }

  const [integrationResult, contactResult, duplicateResult] = await Promise.all([
    admin.from('commerce_whatsapp_integrations')
      .select('waba_id,phone_number_id,access_token_ciphertext,access_token_iv,access_token_tag,status')
      .eq('workspace_id', context.workspace.id).maybeSingle(),
    admin.from('commerce_whatsapp_contacts')
      .select('id,phone_e164,display_name,order_updates_opted_in,marketing_opted_in,opted_out_at,service_window_expires_at')
      .eq('id', body.contact_id).eq('workspace_id', context.workspace.id).maybeSingle(),
    admin.from('commerce_whatsapp_messages')
      .select('id,status')
      .eq('workspace_id', context.workspace.id)
      .eq('outbound_idempotency_key', body.idempotency_key).maybeSingle()
  ]);

  if (integrationResult.error || contactResult.error || duplicateResult.error) {
    return NextResponse.json({ error: 'WhatsApp messaging data could not be verified.' }, { status: 503 });
  }
  if (!integrationResult.data || integrationResult.data.status !== 'active') {
    return NextResponse.json({ error: 'Connect an active WhatsApp Business account first.' }, { status: 409 });
  }
  if (!contactResult.data) return NextResponse.json({ error: 'WhatsApp contact was not found in this workspace.' }, { status: 404 });
  if (duplicateResult.data) return NextResponse.json({
    error: 'This idempotency key has already been used. Check the existing message rather than resending.',
    existing_status: duplicateResult.data.status
  }, { status: 409 });

  const eligibility = evaluateWhatsAppSendPolicy({
    purpose,
    orderUpdatesOptedIn: contactResult.data.order_updates_opted_in,
    marketingOptedIn: contactResult.data.marketing_opted_in,
    optedOutAt: contactResult.data.opted_out_at,
    serviceWindowExpiresAt: contactResult.data.service_window_expires_at,
    templateName: templateName || null
  });
  if (!eligibility.allowed) return NextResponse.json({ error: eligibility.reason }, { status: 403 });
  if (eligibility.requiresApprovedTemplate && !templateName) {
    return NextResponse.json({ error: 'An approved message template is required outside the customer service window.' }, { status: 422 });
  }

  const config = readWhatsAppGraphConfig();
  const appSecret = process.env.COMMERCE_WHATSAPP_APP_SECRET;
  if (!config || !appSecret) return NextResponse.json({ error: 'WhatsApp Cloud API credentials are not configured.' }, { status: 503 });
  const recipient = toWhatsAppRecipient(contactResult.data.phone_e164);
  if (!recipient) return NextResponse.json({ error: 'The stored contact phone number is invalid.' }, { status: 422 });

  let accessToken: string;
  try {
    accessToken = decryptWhatsAppAccessToken({
      ciphertext: integrationResult.data.access_token_ciphertext,
      iv: integrationResult.data.access_token_iv,
      tag: integrationResult.data.access_token_tag
    }, config.encryptionKey, context.workspace.id, integrationResult.data.phone_number_id);
  } catch {
    return NextResponse.json({ error: 'WhatsApp credentials could not be decrypted. Reconnect the business account.' }, { status: 503 });
  }

  let templateComponents: Array<Record<string, unknown>> = [];
  if (templateName) {
    const proof = createHmac('sha256', appSecret).update(accessToken).digest('hex');
    const templateUrl = new URL(buildWhatsAppGraphUrl(config.version,
      integrationResult.data.waba_id + '/message_templates?name=' + encodeURIComponent(templateName) + '&fields=name,status,language,category'));
    templateUrl.searchParams.set('appsecret_proof', proof);
    try {
      const templateResponse = await fetch(templateUrl, {
        headers: { Authorization: 'Bearer ' + accessToken }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000)
      });
      const templateResult: unknown = await templateResponse.json().catch(() => null);
      const templates = isRecord(templateResult) && Array.isArray(templateResult.data) ? templateResult.data.filter(isRecord) : [];
      const expectedCategory = purpose === 'marketing' ? 'MARKETING' : 'UTILITY';
      const approved = templates.some(item => item.name === templateName && item.status === 'APPROVED' && item.language === language && item.category === expectedCategory);
      if (!templateResponse.ok || !approved) return NextResponse.json({ error: 'The selected WhatsApp message template is not approved for this language.' }, { status: 422 });
    } catch {
      return NextResponse.json({ error: 'Meta could not verify the selected message template.' }, { status: 502 });
    }
    templateComponents = parameters.length
      ? [{ type: 'body', parameters: parameters.map(parameter => ({ type: 'text', text: parameter.text })) }]
      : [];
  }

  const now = new Date().toISOString();
  const localId = randomUUID();
  const placeholderMessageId = 'pending.' + localId;
  const { data: pendingMessage, error: pendingError } = await admin.from('commerce_whatsapp_messages').insert({
    workspace_id: context.workspace.id,
    contact_id: contactResult.data.id,
    provider_message_id: placeholderMessageId,
    outbound_idempotency_key: body.idempotency_key,
    direction: 'outbound',
    message_type: templateName ? 'template' : 'text',
    status: 'pending',
    body: text || '[template:' + templateName + ']',
    occurred_at: now
  }).select('id').single();
  if (pendingError || !pendingMessage) {
    return NextResponse.json({ error: pendingError?.code === '23505'
      ? 'This idempotency key has already been used. Do not resend automatically.'
      : 'The message could not be safely queued.' }, { status: pendingError?.code === '23505' ? 409 : 503 });
  }

  const appSecretProof = createHmac('sha256', appSecret).update(accessToken).digest('hex');
  const graphUrl = new URL(buildWhatsAppGraphUrl(config.version, integrationResult.data.phone_number_id + '/messages'));
  graphUrl.searchParams.set('appsecret_proof', appSecretProof);
  const payload = templateName ? {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: recipient, type: 'template',
    template: { name: templateName, language: { code: language }, ...(templateComponents.length ? { components: templateComponents } : {}) }
  } : {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: recipient, type: 'text',
    text: { body: text, preview_url: false }
  };

  let providerResponse: unknown;
  let responseOk = false;
  try {
    const response = await fetch(graphUrl, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000), body: JSON.stringify(payload)
    });
    providerResponse = await response.json().catch(() => null);
    responseOk = response.ok;
  } catch {
    await admin.from('commerce_whatsapp_messages').update({
      status: 'failed', provider_error_code: 'provider_outcome_unknown', updated_at: new Date().toISOString()
    }).eq('id', pendingMessage.id).eq('workspace_id', context.workspace.id);
    return NextResponse.json({
      error: 'The provider outcome is unknown. The message has not been automatically retried; check the WhatsApp conversation before creating a new message.'
    }, { status: 502 });
  }

  if (!responseOk || !isRecord(providerResponse)) {
    const providerError = isRecord(providerResponse) && isRecord(providerResponse.error) ? providerResponse.error : null;
    const errorCode = providerError && (typeof providerError.code === 'number' || typeof providerError.code === 'string')
      ? String(providerError.code).slice(0, 80) : 'provider_rejected';
    await admin.from('commerce_whatsapp_messages').update({
      status: 'failed', provider_error_code: errorCode, updated_at: new Date().toISOString()
    }).eq('id', pendingMessage.id).eq('workspace_id', context.workspace.id);
    return NextResponse.json({ error: 'Meta rejected the WhatsApp message. Check the number, permissions, template and messaging limits.' }, { status: 502 });
  }

  const messages = Array.isArray(providerResponse.messages) ? providerResponse.messages.filter(isRecord) : [];
  const providerMessageId = typeof messages[0]?.id === 'string' ? messages[0].id : '';
  if (!/^wamid\.[A-Za-z0-9_./-]{8,500}$/.test(providerMessageId)) {
    await admin.from('commerce_whatsapp_messages').update({
      status: 'failed', provider_error_code: 'provider_response_missing_id', updated_at: new Date().toISOString()
    }).eq('id', pendingMessage.id).eq('workspace_id', context.workspace.id);
    return NextResponse.json({
      error: 'Meta did not return a message ID. The provider outcome may be uncertain; do not retry automatically.'
    }, { status: 502 });
  }

  const { error: updateError } = await admin.from('commerce_whatsapp_messages').update({
    provider_message_id: providerMessageId, status: 'sent', occurred_at: new Date().toISOString(), updated_at: new Date().toISOString()
  }).eq('id', pendingMessage.id).eq('workspace_id', context.workspace.id);
  if (updateError) {
    return NextResponse.json({
      error: 'Meta accepted the message, but Commerce could not persist the provider reference. Do not resend; reconcile by checking the WhatsApp conversation.'
    }, { status: 503 });
  }

  const { error: socialChannelError } = await admin.rpc('sync_commerce_social_whatsapp_channel', {
    p_workspace_id: context.workspace.id
  });
  if (socialChannelError) {
    return NextResponse.json({
      error: 'Meta accepted the message, but the Social inbox channel could not be synchronized. Do not resend this message.'
    }, { status: 503 });
  }

  const { error: socialMessageError } = await admin.rpc('record_commerce_social_whatsapp_message', {
    p_workspace_id: context.workspace.id,
    p_phone_number_id: integrationResult.data.phone_number_id,
    p_waba_id: integrationResult.data.waba_id,
    p_phone_e164: contactResult.data.phone_e164,
    p_display_name: contactResult.data.display_name,
    p_legacy_whatsapp_contact_id: contactResult.data.id,
    p_provider_message_id: providerMessageId,
    p_direction: 'outbound',
    p_message_type: templateName ? 'system' : 'text',
    p_body: templateName ? '[template:' + templateName + ']' : text,
    p_delivery_status: 'sent',
    p_provider_created_at: new Date().toISOString(),
    p_sent_by: context.user.id,
    p_failure_code: null
  });
  if (socialMessageError) {
    return NextResponse.json({
      error: 'Meta accepted the message, but the Social inbox record could not be saved. Do not resend; check the WhatsApp conversation and reconcile the inbox.'
    }, { status: 503 });
  }


  await admin.from('commerce_audit_logs').insert({
    workspace_id: context.workspace.id, actor_user_id: context.user.id, action: 'whatsapp.message_sent',
    entity_type: 'whatsapp_message', entity_id: pendingMessage.id, metadata: { purpose, message_type: templateName ? 'template' : 'text' }
  });
  return NextResponse.json({ id: pendingMessage.id, status: 'sent', provider_message_id: providerMessageId }, {
    headers: { 'Cache-Control': 'no-store' }
  });
}
