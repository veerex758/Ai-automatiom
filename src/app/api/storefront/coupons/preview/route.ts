import { createHmac } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createCommercePaymentService } from '@/lib/payments/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid coupon request.' }, { status: 400 });
  }
  if (!isRecord(body)
    || typeof body.workspace_slug !== 'string'
    || typeof body.store_slug !== 'string'
    || typeof body.code !== 'string'
    || !/^[A-Za-z0-9_-]{3,32}$/.test(body.code)
    || !Array.isArray(body.items)
    || body.items.length < 1 || body.items.length > 20) {
    return NextResponse.json({ error: 'Enter a valid coupon code and cart.' }, { status: 400 });
  }
  const items: Array<{ variant_id: string; quantity: number }> = [];
  for (const item of body.items) {
    if (!isRecord(item)
      || typeof item.variant_id !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item.variant_id)
      || !Number.isInteger(item.quantity) || Number(item.quantity) < 1 || Number(item.quantity) > 100) {
      return NextResponse.json({ error: 'The cart contains an invalid item.' }, { status: 400 });
    }
    items.push({ variant_id: item.variant_id, quantity: Number(item.quantity) });
  }

  try {
    const supabase = createCommercePaymentService();
    const secret = process.env.COMMERCE_ANALYTICS_HMAC_SECRET || process.env.COMMERCE_SUPABASE_SECRET_KEY;
    if (!secret) return NextResponse.json({ error: 'Coupon validation is not configured.' }, { status: 503 });
    const forwardedFor = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
    const clientAddress = forwardedFor || request.headers.get('x-real-ip') || 'unknown-client';
    const rateKey = createHmac('sha256', secret).update(clientAddress).digest('hex');
    const { data: allowed, error: rateLimitError } = await supabase.rpc('consume_commerce_coupon_preview_rate_limit', {
      p_rate_key: rateKey,
      p_max_requests: 20
    });
    if (rateLimitError || allowed !== true) {
      return NextResponse.json({ error: 'Too many coupon checks. Please try again shortly.' }, { status: 429 });
    }
    const { data, error } = await supabase.rpc('preview_commerce_coupon', {
      p_workspace_slug: body.workspace_slug, p_store_slug: body.store_slug,
      p_code: body.code.toUpperCase(), p_items: items
    });
    if (error || !data || data.valid !== true) {
      return NextResponse.json({ error: 'This coupon is invalid, expired or not eligible for this cart.' }, { status: 422 });
    }
    return NextResponse.json({
      valid: true, discount_minor: Number(data.discount_minor) || 0,
      subtotal_minor: Number(data.subtotal_minor) || 0, currency: data.currency || 'NGN'
    });
  } catch {
    return NextResponse.json({ error: 'Coupon validation is temporarily unavailable.' }, { status: 503 });
  }
}
