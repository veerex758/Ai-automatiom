import { createHmac } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_EVENTS = new Set([
  'store_view', 'product_view', 'share_link_clicked', 'add_to_cart', 'checkout_started', 'coupon_applied'
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid event.' }, { status: 400 });
  }
  if (!isRecord(body)
    || typeof body.workspace_slug !== 'string'
    || typeof body.store_slug !== 'string'
    || typeof body.event_type !== 'string'
    || !ALLOWED_EVENTS.has(body.event_type)
    || typeof body.visitor_id !== 'string'
    || !/^[0-9a-f-]{36}$/i.test(body.visitor_id)) {
    return NextResponse.json({ error: 'Invalid event.' }, { status: 400 });
  }

  const workspaceSlug = body.workspace_slug.toLowerCase();
  const storeSlug = body.store_slug.toLowerCase();
  const productSlug = typeof body.product_slug === 'string' ? body.product_slug : null;
  const shareToken = typeof body.share_token === 'string' && /^[a-f0-9]{48}$/.test(body.share_token)
    ? body.share_token : null;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(workspaceSlug)
    || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(storeSlug)
    || (productSlug !== null && !/^[a-z0-9-]{1,120}$/.test(productSlug))) {
    return NextResponse.json({ error: 'Invalid event destination.' }, { status: 400 });
  }

  try {
    const admin = createCommerceAdminClient();
    const { data: workspace } = await admin.from('commerce_workspaces')
      .select('id').eq('slug', workspaceSlug).maybeSingle();
    if (!workspace) return NextResponse.json({ ok: true }, { status: 202 });
    const { data: store } = await admin.from('commerce_stores')
      .select('id,workspace_id,status').eq('workspace_id', workspace.id).eq('slug', storeSlug).maybeSingle();
    if (!store || store.workspace_id !== workspace.id || store.status !== 'active') {
      return NextResponse.json({ ok: true }, { status: 202 });
    }

    let productId: string | null = null;
    if (productSlug) {
      const { data: product } = await admin.from('commerce_products')
        .select('id,status').eq('workspace_id', workspace.id).eq('public_slug', productSlug).maybeSingle();
      if (!product || product.status !== 'active') return NextResponse.json({ ok: true }, { status: 202 });
      productId = product.id;
    }

    let shareLinkId: string | null = null;
    if (shareToken) {
      const { data: share } = await admin.from('commerce_store_share_links')
        .select('id').eq('workspace_id', workspace.id).eq('store_id', store.id)
        .eq('token', shareToken).maybeSingle();
      shareLinkId = share?.id ?? null;
    }

    const secret = process.env.COMMERCE_ANALYTICS_HMAC_SECRET || process.env.COMMERCE_SUPABASE_SECRET_KEY;
    if (!secret) return NextResponse.json({ error: 'Analytics is not configured.' }, { status: 503 });
    const visitorHash = createHmac('sha256', secret).update(body.visitor_id.toLowerCase()).digest('hex');

    const { error } = await admin.from('commerce_marketing_events').insert({
      workspace_id: workspace.id, store_id: store.id, product_id: productId,
      share_link_id: shareLinkId, event_type: body.event_type,
      visitor_hash: visitorHash, safe_metadata: {}
    });
    if (error) return NextResponse.json({ error: 'Event could not be recorded.' }, { status: 503 });
    return NextResponse.json({ ok: true }, { status: 202 });
  } catch {
    return NextResponse.json({ error: 'Analytics is temporarily unavailable.' }, { status: 503 });
  }
}
