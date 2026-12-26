import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { isWhatsAppGlobalOptOutMessage, normalizeWhatsAppPhone, verifyMetaWebhookSignature } from '@/lib/whatsapp/cloud-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function constantTimeTextEqual(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function webhookBody(challenge: string) {
  return new Response(challenge, {
    status: 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

export async function GET(request: Request) {
  const configuredToken = process.env.COMMERCE_WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  if (!configuredToken || configuredToken.length < 24) {
    return NextResponse.json({ error: 'WhatsApp webhook verification is not configured.' }, { status: 503 });
  }
  const url = new URL(request.url);
  const mode = url.searchParams.get('hub.mode') ?? '';
  const suppliedToken = url.searchParams.get('hub.verify_token') ?? '';
  const challenge = url.searchParams.get('hub.challenge') ?? '';
  if (mode !== 'subscribe' || !challenge || challenge.length > 200
    || !constantTimeTextEqual(suppliedToken, configuredToken)) {
    return new Response('Forbidden', { status: 403 });
  }
  return webhookBody(challenge);
}

export async function POST(request: Request) {
  const appSecret = process.env.COMMERCE_WHATSAPP_APP_SECRET;
  if (!appSecret) return NextResponse.json({ error: 'WhatsApp webhook signing is not configured.' }, { status: 503 });

  let rawBody: Buffer;
  try {
    const body = await request.arrayBuffer();
    if (body.byteLength < 2 || body.byteLength > 1_000_000) {
      return NextResponse.json({ error: 'Invalid WhatsApp webhook payload size.' }, { status: 413 });
    }
    rawBody = Buffer.from(body);
  } catch {
    return NextResponse.json({ error: 'WhatsApp webhook payload could not be read.' }, { status: 400 });
  }

  if (!verifyMetaWebhookSignature(rawBody, request.headers.get('x-hub-signature-256'), appSecret)) {
    return NextResponse.json({ error: 'Invalid Meta webhook signature.' }, { status: 401 });
  }

  let payload: unknown;
  try { payload = JSON.parse(rawBody.toString('utf8')); }
  catch { return NextResponse.json({ error: 'Invalid JSON webhook payload.' }, { status: 400 }); }
  if (!isRecord(payload) || payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) {
    return NextResponse.json({ error: 'Unsupported WhatsApp webhook payload.' }, { status: 400 });
  }

  let admin;
  try { admin = createCommerceAdminClient(); }
  catch { return NextResponse.json({ error: 'Commerce webhook storage is unavailable.' }, { status: 503 }); }

  const baseHash = createHash('sha256').update(rawBody).digest('hex');
  let processed = 0;

  try {
    for (const [entryIndex, rawEntry] of payload.entry.entries()) {
      if (!isRecord(rawEntry) || !Array.isArray(rawEntry.changes)) continue;
      const wabaId = typeof rawEntry.id === 'string' ? rawEntry.id : '';

      for (const [changeIndex, rawChange] of rawEntry.changes.entries()) {
        if (!isRecord(rawChange) || rawChange.field !== 'messages' || !isRecord(rawChange.value)) continue;
        const value = rawChange.value;
        const metadata = isRecord(value.metadata) ? value.metadata : null;
        const phoneNumberId = metadata && typeof metadata.phone_number_id === 'string' ? metadata.phone_number_id : '';
        if (!/^[0-9]{5,40}$/.test(phoneNumberId)) continue;

        const { data: integration, error: integrationError } = await admin.from('commerce_whatsapp_integrations')
          .select('workspace_id,waba_id,phone_number_id,display_phone_number,verified_name,status')
          .eq('phone_number_id', phoneNumberId)
          .maybeSingle();
        if (integrationError) throw new Error('integration_lookup_failed');
        if (!integration || integration.status !== 'active' || integration.waba_id !== wabaId) continue;
        const { error: socialChannelError } = await admin.rpc('sync_commerce_social_whatsapp_channel', {
          p_workspace_id: integration.workspace_id
        });
        if (socialChannelError) throw new Error('social_channel_sync_failed');


        const eventKey = createHash('sha256')
          .update(`${baseHash}:${entryIndex}:${changeIndex}:${phoneNumberId}`)
          .digest('hex');
        const { error: eventCreateError } = await admin.from('commerce_whatsapp_webhook_events').upsert({
          workspace_id: integration.workspace_id,
          event_key: eventKey,
          event_type: 'messages',
          status: 'pending',
          error_code: null
        }, { onConflict: 'workspace_id,event_key', ignoreDuplicates: true });
        if (eventCreateError) throw new Error('event_save_failed');

        const { data: event, error: eventLookupError } = await admin.from('commerce_whatsapp_webhook_events')
          .select('id,status')
          .eq('workspace_id', integration.workspace_id)
          .eq('event_key', eventKey)
          .single();
        if (eventLookupError || !event) throw new Error('event_lookup_failed');
        if (event.status === 'processed') continue;

        try {
          const providerContacts = Array.isArray(value.contacts) ? value.contacts.filter(isRecord) : [];
          const inboundMessages = Array.isArray(value.messages) ? value.messages.filter(isRecord) : [];
          const statusUpdates = Array.isArray(value.statuses) ? value.statuses.filter(isRecord) : [];

          for (const message of inboundMessages) {
            const phone = typeof message.from === 'string' ? normalizeWhatsAppPhone(message.from) : null;
            const providerMessageId = typeof message.id === 'string' ? message.id : '';
            if (!phone || !/^wamid\.[A-Za-z0-9_./-]{8,500}$/.test(providerMessageId)) continue;
            const profile = providerContacts.find((contact) => isRecord(contact.profile)
              && (contact.wa_id === message.from || contact.wa_id === phone?.slice(1)));
            const displayName = profile && isRecord(profile.profile) && typeof profile.profile.name === 'string'
              ? profile.profile.name.slice(0, 120) : null;
            const now = new Date();
            const serviceWindowExpiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
            const { data: contact, error: contactError } = await admin.from('commerce_whatsapp_contacts').upsert({
              workspace_id: integration.workspace_id,
              phone_e164: phone,
              ...(displayName ? { display_name: displayName } : {}),
              last_inbound_at: now.toISOString(),
              service_window_expires_at: serviceWindowExpiresAt,
              updated_at: now.toISOString()
            }, { onConflict: 'workspace_id,phone_e164' }).select('id').single();
            if (contactError || !contact) throw new Error('contact_upsert_failed');

            const messageType = typeof message.type === 'string'
              && ['text','image','video','audio','document','location','interactive','contacts'].includes(message.type)
              ? message.type : 'unknown';
            let textBody: string | null = null;
            if (messageType === 'text' && isRecord(message.text) && typeof message.text.body === 'string') {
              textBody = message.text.body.slice(0, 4096);
            } else if (messageType === 'interactive' && isRecord(message.interactive)) {
              const interactive = message.interactive;
              if (isRecord(interactive.button_reply) && typeof interactive.button_reply.title === 'string') textBody = interactive.button_reply.title.slice(0, 4096);
              else if (isRecord(interactive.list_reply) && typeof interactive.list_reply.title === 'string') textBody = interactive.list_reply.title.slice(0, 4096);
            }
            const timestamp = typeof message.timestamp === 'string' && /^[0-9]{9,12}$/.test(message.timestamp)
              ? new Date(Number(message.timestamp) * 1000).toISOString() : now.toISOString();

            const { error: messageError } = await admin.from('commerce_whatsapp_messages').upsert({
              workspace_id: integration.workspace_id,
              contact_id: contact.id,
              provider_message_id: providerMessageId,
              direction: 'inbound',
              message_type: messageType,
              status: 'received',
              body: textBody,
              occurred_at: timestamp
            }, { onConflict: 'workspace_id,provider_message_id', ignoreDuplicates: true });
            if (messageError) throw new Error('inbound_message_save_failed');
            const socialMessageType = ['image','video','audio','document'].includes(messageType)
              ? messageType
              : (messageType === 'text' || (messageType === 'interactive' && textBody) ? 'text' : 'system');
            const { error: socialMessageError } = await admin.rpc('record_commerce_social_whatsapp_message', {
              p_workspace_id: integration.workspace_id,
              p_phone_number_id: phoneNumberId,
              p_waba_id: wabaId,
              p_phone_e164: phone,
              p_display_name: displayName,
              p_legacy_whatsapp_contact_id: contact.id,
              p_provider_message_id: providerMessageId,
              p_direction: 'inbound',
              p_message_type: socialMessageType,
              p_body: textBody,
              p_delivery_status: 'received',
              p_provider_created_at: timestamp,
              p_sent_by: null,
              p_failure_code: null
            });
            if (socialMessageError) throw new Error('social_inbound_sync_failed');

            if (textBody && isWhatsAppGlobalOptOutMessage(textBody)) {
              const optedOutAt = new Date().toISOString();
              const { error: optOutError } = await admin.from('commerce_whatsapp_contacts').update({
                order_updates_opted_in: false,
                marketing_opted_in: false,
                order_updates_opted_in_at: null,
                marketing_opted_in_at: null,
                order_updates_consent_source: null,
                marketing_consent_source: null,
                consent_evidence: null,
                opted_out_at: optedOutAt,
                updated_at: optedOutAt
              }).eq('id', contact.id).eq('workspace_id', integration.workspace_id);
              if (optOutError) throw new Error('contact_opt_out_failed');
              const { error: consentEventError } = await admin.from('commerce_whatsapp_consent_events').insert({
                workspace_id: integration.workspace_id,
                contact_id: contact.id,
                purpose: 'all_messages',
                decision: 'opted_out',
                consent_source: 'whatsapp_keyword',
                evidence: 'Customer requested to stop all WhatsApp messages using an inbound opt-out keyword.',
                recorded_by: null
              });
              if (consentEventError) throw new Error('contact_opt_out_history_failed');
              await admin.from('commerce_audit_logs').insert({
                workspace_id: integration.workspace_id,
                actor_user_id: null,
                action: 'whatsapp.contact_opted_out_by_keyword',
                entity_type: 'whatsapp_contact',
                entity_id: contact.id,
                metadata: { keyword: 'global_opt_out', source: 'signed_meta_webhook' }
              });
            }
            processed += 1;
          }

          for (const update of statusUpdates) {
            const providerMessageId = typeof update.id === 'string' ? update.id : '';
            const status = typeof update.status === 'string' && ['sent','delivered','read','failed'].includes(update.status)
              ? update.status : null;
            if (!providerMessageId || !status) continue;
            const errors = Array.isArray(update.errors) ? update.errors.filter(isRecord) : [];
            const errorCode = errors[0] && (typeof errors[0].code === 'number' || typeof errors[0].code === 'string')
              ? String(errors[0].code).slice(0, 80) : null;
            const timestamp = typeof update.timestamp === 'string' && /^[0-9]{9,12}$/.test(update.timestamp)
              ? new Date(Number(update.timestamp) * 1000).toISOString() : new Date().toISOString();
            const { data: outboundRecord, error: outboundLookupError } = await admin.from('commerce_whatsapp_messages')
              .select('id,contact_id')
              .eq('workspace_id', integration.workspace_id)
              .eq('provider_message_id', providerMessageId)
              .eq('direction', 'outbound')
              .maybeSingle();
            if (outboundLookupError) throw new Error('message_status_lookup_failed');

            let recipientPhone = typeof update.recipient_id === 'string'
              ? normalizeWhatsAppPhone(update.recipient_id) : null;
            let legacyContactId: string | null = outboundRecord?.contact_id ?? null;

            if (outboundRecord) {
              const { error: statusError } = await admin.from('commerce_whatsapp_messages')
                .update({ status, provider_error_code: errorCode, updated_at: new Date().toISOString() })
                .eq('workspace_id', integration.workspace_id)
                .eq('id', outboundRecord.id);
              if (statusError) throw new Error('message_status_update_failed');
            } else if (recipientPhone) {
              // A provider send may have succeeded even if the HTTP response timed out.
              // Store the verified delivery event as a provider-backed outbound record.
              const { data: contact, error: contactError } = await admin.from('commerce_whatsapp_contacts').upsert({
                workspace_id: integration.workspace_id,
                phone_e164: recipientPhone,
                updated_at: new Date().toISOString()
              }, { onConflict: 'workspace_id,phone_e164' }).select('id').single();
              if (contactError || !contact) throw new Error('status_contact_upsert_failed');
              legacyContactId = contact.id;
              const { error: messageUpsertError } = await admin.from('commerce_whatsapp_messages').upsert({
                workspace_id: integration.workspace_id,
                contact_id: contact.id,
                provider_message_id: providerMessageId,
                direction: 'outbound',
                message_type: 'unknown',
                status,
                provider_error_code: errorCode,
                body: null,
                occurred_at: timestamp
              }, { onConflict: 'workspace_id,provider_message_id', ignoreDuplicates: true });
              if (messageUpsertError) throw new Error('status_message_recovery_failed');
            }

            if (!recipientPhone && legacyContactId) {
              const { data: legacyContact, error: legacyContactError } = await admin.from('commerce_whatsapp_contacts')
                .select('phone_e164')
                .eq('workspace_id', integration.workspace_id)
                .eq('id', legacyContactId)
                .maybeSingle();
              if (legacyContactError) throw new Error('status_contact_lookup_failed');
              recipientPhone = legacyContact?.phone_e164 ?? null;
            }

            if (recipientPhone) {
              const { error: socialStatusError } = await admin.rpc('record_commerce_social_whatsapp_message', {
                p_workspace_id: integration.workspace_id,
                p_phone_number_id: phoneNumberId,
                p_waba_id: wabaId,
                p_phone_e164: recipientPhone,
                p_display_name: null,
                p_legacy_whatsapp_contact_id: legacyContactId,
                p_provider_message_id: providerMessageId,
                p_direction: 'outbound',
                p_message_type: 'system',
                p_body: null,
                p_delivery_status: status,
                p_provider_created_at: timestamp,
                p_sent_by: null,
                p_failure_code: errorCode,
                p_status_only: true
              });
              if (socialStatusError) throw new Error('social_delivery_sync_failed');
            }
            processed += 1;
          }

          const { error: markProcessedError } = await admin.from('commerce_whatsapp_webhook_events')
            .update({ status: 'processed', processed_at: new Date().toISOString(), error_code: null })
            .eq('id', event.id)
            .eq('workspace_id', integration.workspace_id);
          if (markProcessedError) throw new Error('event_complete_failed');
        } catch (error) {
          await admin.from('commerce_whatsapp_webhook_events').update({
            status: 'failed', error_code: error instanceof Error ? error.message.slice(0, 80) : 'processing_failed'
          }).eq('id', event.id).eq('workspace_id', integration.workspace_id);
          throw error;
        }
      }
    }
  } catch {
    return NextResponse.json({ error: 'WhatsApp event processing failed. Meta may safely retry this signed event.' }, { status: 500 });
  }

  return NextResponse.json({ received: true, processed }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
}
