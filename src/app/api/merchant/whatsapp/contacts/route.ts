import { NextResponse } from 'next/server';
import { getMerchantContext } from '@/lib/merchant';
import { canManageOrders } from '@/lib/merchant-permissions';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { normalizeWhatsAppPhone } from '@/lib/whatsapp/cloud-api';

export const dynamic = 'force-dynamic';
type ConsentSource = 'web_checkout' | 'physical_store' | 'written' | 'whatsapp_keyword' | 'imported' | 'operator';
const SOURCES = new Set<ConsentSource>(['web_checkout','physical_store','written','whatsapp_keyword','imported','operator']);

function sameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch { return false; }
}

async function readBody(request: Request) {
  try {
    const raw = await request.text();
    if (raw.length > 4000) return null;
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

export async function GET() {
  const context = await getMerchantContext();
  if (!canManageOrders(context.role)) return NextResponse.json({ error: 'Your role cannot view WhatsApp contacts.' }, { status: 403 });
  const { data, error } = await context.supabase.from('commerce_whatsapp_contacts')
    .select('id,phone_e164,display_name,order_updates_opted_in,marketing_opted_in,order_updates_opted_in_at,marketing_opted_in_at,opted_out_at,last_inbound_at,service_window_expires_at,created_at,updated_at')
    .eq('workspace_id', context.workspace.id).order('updated_at', { ascending: false }).limit(100);
  if (error) return NextResponse.json({ error: 'WhatsApp contacts are unavailable. Apply the integration migration first.' }, { status: 503 });
  return NextResponse.json({ data: data ?? [] }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Cross-origin contact consent requests are not allowed.' }, { status: 403 });
  const context = await getMerchantContext();
  if (!canManageOrders(context.role)) return NextResponse.json({ error: 'Your role cannot manage WhatsApp contacts or consent.' }, { status: 403 });
  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: 'A valid contact consent record is required.' }, { status: 400 });

  const phone = typeof body.phone === 'string' ? normalizeWhatsAppPhone(body.phone) : null;
  const displayName = typeof body.display_name === 'string' ? body.display_name.trim() : '';
  const orderUpdatesOptedIn = body.order_updates_opted_in === true;
  const marketingOptedIn = body.marketing_opted_in === true;
  const globalOptOut = body.global_opt_out === true;
  const consentSource = typeof body.consent_source === 'string' && SOURCES.has(body.consent_source as ConsentSource)
    ? body.consent_source as ConsentSource : null;
  const consentEvidence = typeof body.consent_evidence === 'string' ? body.consent_evidence.trim() : '';
  if (!phone || displayName.length > 120 || ((globalOptOut || orderUpdatesOptedIn || marketingOptedIn)
    && (!consentSource || consentEvidence.length < 15 || consentEvidence.length > 500))) {
    return NextResponse.json({ error: 'Use a valid international phone number. Explicit opt-in requires a source and at least 15 characters of consent evidence.' }, { status: 400 });
  }

  const now = new Date().toISOString();
  let admin;
  try { admin = createCommerceAdminClient(); }
  catch { return NextResponse.json({ error: 'Commerce server credentials are unavailable.' }, { status: 503 }); }

  const orderOptIn = !globalOptOut && orderUpdatesOptedIn;
  const marketingOptIn = !globalOptOut && marketingOptedIn;
  const { data: existingContact, error: existingError } = await admin.from('commerce_whatsapp_contacts')
    .select('id,opted_out_at,order_updates_opted_in,marketing_opted_in')
    .eq('workspace_id', context.workspace.id)
    .eq('phone_e164', phone)
    .maybeSingle();
  if (existingError) return NextResponse.json({ error: 'The current consent record could not be loaded.' }, { status: 503 });

  const { data: contact, error } = await admin.from('commerce_whatsapp_contacts').upsert({
    workspace_id: context.workspace.id,
    phone_e164: phone,
    ...(displayName ? { display_name: displayName } : {}),
    order_updates_opted_in: orderOptIn,
    marketing_opted_in: marketingOptIn,
    order_updates_opted_in_at: orderOptIn ? now : null,
    marketing_opted_in_at: marketingOptIn ? now : null,
    order_updates_consent_source: orderOptIn ? consentSource : null,
    marketing_consent_source: marketingOptIn ? consentSource : null,
    consent_evidence: orderOptIn || marketingOptIn ? consentEvidence : null,
    opted_out_at: globalOptOut ? now : (orderOptIn || marketingOptIn ? null : existingContact?.opted_out_at ?? null),
    updated_at: now
  }, { onConflict: 'workspace_id,phone_e164' })
    .select('id,phone_e164,display_name,order_updates_opted_in,marketing_opted_in,opted_out_at,last_inbound_at,service_window_expires_at').single();
  if (error || !contact) return NextResponse.json({ error: 'The WhatsApp consent record could not be saved.' }, { status: 503 });

  const consentEvents: Array<Record<string, unknown>> = [];
  if (globalOptOut) {
    consentEvents.push({
      workspace_id: context.workspace.id, contact_id: contact.id, purpose: 'all_messages', decision: 'opted_out',
      consent_source: consentSource, evidence: consentEvidence, recorded_by: context.user.id
    });
  } else {
    if (orderOptIn && !existingContact?.order_updates_opted_in) {
      consentEvents.push({ workspace_id: context.workspace.id, contact_id: contact.id, purpose: 'order_updates', decision: 'opted_in', consent_source: consentSource, evidence: consentEvidence, recorded_by: context.user.id });
    } else if (!orderOptIn && existingContact?.order_updates_opted_in) {
      consentEvents.push({ workspace_id: context.workspace.id, contact_id: contact.id, purpose: 'order_updates', decision: 'opted_out', consent_source: 'operator', evidence: 'Order update permission was removed by a workspace operator.', recorded_by: context.user.id });
    }
    if (marketingOptIn && !existingContact?.marketing_opted_in) {
      consentEvents.push({ workspace_id: context.workspace.id, contact_id: contact.id, purpose: 'marketing', decision: 'opted_in', consent_source: consentSource, evidence: consentEvidence, recorded_by: context.user.id });
    } else if (!marketingOptIn && existingContact?.marketing_opted_in) {
      consentEvents.push({ workspace_id: context.workspace.id, contact_id: contact.id, purpose: 'marketing', decision: 'opted_out', consent_source: 'operator', evidence: 'Marketing permission was removed by a workspace operator.', recorded_by: context.user.id });
    }
  }
  if (consentEvents.length) {
    const { error: historyError } = await admin.from('commerce_whatsapp_consent_events').insert(consentEvents);
    if (historyError) return NextResponse.json({ error: 'The contact was updated, but its append-only consent history could not be recorded. Review the contact before sending messages.' }, { status: 503 });
  }

  await admin.from('commerce_audit_logs').insert({
    workspace_id: context.workspace.id, actor_user_id: context.user.id,
    action: globalOptOut ? 'whatsapp.contact_opted_out' : 'whatsapp.contact_consent_updated',
    entity_type: 'whatsapp_contact', entity_id: contact.id,
    metadata: { order_updates_opted_in: orderOptIn, marketing_opted_in: marketingOptIn, consent_source: consentSource, consent_events: consentEvents.length }
  });
  return NextResponse.json({ contact }, { headers: { 'Cache-Control': 'no-store' } });
}
