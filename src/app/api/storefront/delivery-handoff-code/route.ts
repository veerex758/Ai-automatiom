import { randomInt } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createShipmentHandoffCodeHash, maskNigerianPhone, normalizeNigerianPhoneForTermii } from '@/lib/logistics/handoff-otp';
import { getTermiiAcceptedMessageId } from '@/lib/logistics/termii-sms';
import { createCommerceAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function response(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store, private', Pragma: 'no-cache' }
  });
}
function termiiConfig() {
  const apiKey = process.env.TERMII_API_KEY;
  const senderId = process.env.TERMII_SENDER_ID;
  const base = process.env.TERMII_BASE_URL;
  if (!apiKey || !senderId || !base || !/^[A-Za-z0-9 _-]{3,11}$/.test(senderId)) return null;
  try {
    const url = new URL(base);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
    return { apiKey, senderId, endpoint: new URL('/api/sms/send', url).toString() };
  } catch {
    return null;
  }
}
async function sendTermiiSms(phone: string, message: string) {
  const config = termiiConfig();
  if (!config) throw new Error('Termii SMS is not configured.');
  const result = await fetch(config.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({
      api_key: config.apiKey,
      to: phone,
      from: config.senderId,
      sms: message,
      type: 'plain',
      channel: 'dnd'
    })
  });
  const payload: unknown = await result.json().catch(() => null);
  const messageId = getTermiiAcceptedMessageId(result.ok, payload);
  if (!messageId) throw new Error('Termii did not confirm SMS acceptance.');
  return messageId;
}

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); }
  catch { return response({ error: 'Invalid handoff-code request.' }, 400); }

  if (!isRecord(body) || typeof body.public_token !== 'string'
    || !/^[0-9a-f]{32}$/.test(body.public_token)
    || typeof body.shipment_id !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.shipment_id)) {
    return response({ error: 'Invalid handoff-code request.' }, 400);
  }

  const secret = process.env.COMMERCE_HANDOFF_OTP_SECRET;
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32 || !termiiConfig()) {
    return response({ error: 'SMS handoff is not configured. Please contact the seller.' }, 503);
  }

  try {
    const admin = createCommerceAdminClient();
    const { data: order, error: orderError } = await admin.from('commerce_orders')
      .select('id,workspace_id,payment_status')
      .eq('public_token', body.public_token)
      .maybeSingle();
    if (orderError || !order || order.payment_status !== 'paid') {
      return response({ error: 'This delivery is not eligible for a handoff code.' }, 404);
    }

    const { data: shipment, error: shipmentError } = await admin.from('commerce_shipments')
      .select('id,status,order_id,workspace_id')
      .eq('id', body.shipment_id)
      .eq('order_id', order.id)
      .eq('workspace_id', order.workspace_id)
      .maybeSingle();
    if (shipmentError || !shipment || shipment.status !== 'out_for_delivery') {
      return response({ error: 'A handoff code is available only while the shipment is out for delivery.' }, 409);
    }

    const { data: address, error: addressError } = await admin.from('commerce_order_addresses')
      .select('phone')
      .eq('order_id', order.id)
      .eq('workspace_id', order.workspace_id)
      .maybeSingle();
    if (addressError || !address || typeof address.phone !== 'string') {
      return response({ error: 'The saved delivery phone number is unavailable. Contact the seller.' }, 409);
    }

    let phone: string;
    let phoneHint: string;
    try {
      phone = normalizeNigerianPhoneForTermii(address.phone);
      phoneHint = maskNigerianPhone(address.phone);
    } catch {
      return response({ error: 'The saved delivery phone number is invalid. Contact the seller.' }, 409);
    }

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const codeHash = createShipmentHandoffCodeHash(shipment.id, code, secret);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const { data, error } = await admin.rpc('issue_commerce_shipment_handoff_otp', {
      p_workspace_id: order.workspace_id,
      p_shipment_id: shipment.id,
      p_code_hash: codeHash,
      p_expires_at: expiresAt
    });
    if (error || !isRecord(data)) return response({ error: 'A handoff code could not be created.' }, 503);
    if (data.status === 'active') return response({ error: 'A code is already active. Check the saved delivery phone or wait for it to expire.' }, 409);
    if (data.status === 'cooldown') return response({ error: 'Please wait before requesting another handoff code.' }, 429);
    if (data.status === 'issue_limit') return response({ error: 'The handoff-code request limit was reached. Contact the seller.' }, 429);
    if (data.status !== 'issued') return response({ error: 'This shipment is not currently eligible for a handoff code.' }, 409);

    try {
      await sendTermiiSms(phone,
        'Commerce delivery handoff code: ' + code + '. Share it only when you have physically received your parcel. It expires in 15 minutes.');
    } catch {
      await admin.rpc('revoke_commerce_shipment_handoff_otp', {
        p_workspace_id: order.workspace_id,
        p_shipment_id: shipment.id,
        p_code_hash: codeHash
      });
      return response({ error: 'The SMS provider did not confirm sending the code. Try again later or contact the seller.' }, 503);
    }

    return response({ sent: true, destination: phoneHint, expires_at: expiresAt }, 200);
  } catch {
    return response({ error: 'Delivery handoff is temporarily unavailable.' }, 503);
  }
}
