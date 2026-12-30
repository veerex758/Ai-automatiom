import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { canManageStores } from '@/lib/merchant-permissions';
import { getActiveWorkspaceMembership } from '@/lib/merchant-workspace';
import { PRODUCT_MEDIA_BUCKET } from '@/lib/product-media';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_request: Request, context: { params: Promise<{ storeId: string; productId: string }> }) {
  const { storeId, productId } = await context.params;
  if (!UUID.test(storeId) || !UUID.test(productId)) return new NextResponse(null, { status: 404 });

  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return new NextResponse(null, { status: 404 });

    const admin = createCommerceAdminClient();
    const { data: store } = await admin.from('commerce_stores')
      .select('id,workspace_id').eq('id', storeId).maybeSingle();
    if (!store) return new NextResponse(null, { status: 404 });

    const activeWorkspace = await getActiveWorkspaceMembership(supabase, user.id);
    const membership = activeWorkspace.membership;
    if (!membership || membership.workspace_id !== store.workspace_id || !canManageStores(membership.role)) {
      return new NextResponse(null, { status: 404 });
    }

    const { data: product } = await admin.from('commerce_products')
      .select('media_object_path').eq('id', productId).eq('workspace_id', store.workspace_id).or('status.eq.active,and(status.eq.draft,store_builder_store_id.eq.' + store.id + ')').maybeSingle();
    if (!product?.media_object_path) return new NextResponse(null, { status: 404 });

    const { data: image, error } = await admin.storage.from(PRODUCT_MEDIA_BUCKET).download(product.media_object_path);
    if (error || !image) return new NextResponse(null, { status: 404 });
    const extension = product.media_object_path.split('.').at(-1)?.toLowerCase();
    const contentType = extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg'
      : extension === 'png' ? 'image/png'
      : extension === 'webp' ? 'image/webp'
      : null;
    if (!contentType) return new NextResponse(null, { status: 404 });

    return new Response(image, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(image.size),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-site'
      }
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
