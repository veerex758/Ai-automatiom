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
    return NextResponse.json({ error: 'Invalid review.' }, { status: 400 });
  }
  if (!isRecord(body)
    || typeof body.public_token !== 'string' || !/^[a-f0-9]{32}$/.test(body.public_token)
    || typeof body.order_item_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.order_item_id)
    || !Number.isInteger(body.rating) || Number(body.rating) < 1 || Number(body.rating) > 5
    || (body.title !== undefined && body.title !== null && (typeof body.title !== 'string' || body.title.length > 100))
    || typeof body.body !== 'string' || body.body.trim().length < 5 || body.body.length > 2000) {
    return NextResponse.json({ error: 'Enter a rating and a review between 5 and 2,000 characters.' }, { status: 400 });
  }
  try {
    const supabase = createCommercePaymentService();
    const { data, error } = await supabase.rpc('submit_guest_commerce_product_review', {
      p_public_token: body.public_token,
      p_order_item_id: body.order_item_id,
      p_rating: Number(body.rating),
      p_title: typeof body.title === 'string' ? body.title.trim() : null,
      p_body: body.body.trim()
    });
    if (error || !data || data.ok !== true) {
      return NextResponse.json({ error: 'This order item is not eligible for another review.' }, { status: 409 });
    }
    return NextResponse.json({ ok: true, status: 'pending' }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Review submission is temporarily unavailable.' }, { status: 503 });
  }
}
