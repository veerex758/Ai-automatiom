import { getCommerceSupabaseAdminSecret } from '@/lib/supabase/admin-config';
import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { PRODUCT_MEDIA_BUCKET } from '@/lib/product-media';
import { getStorefrontProductMediaVersion } from '@/lib/storefront-media-version';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteParams = {
  workspaceSlug: string;
  storeSlug: string;
  productId: string;
};

type PublicCatalog = {
  products?: Array<{ id: string }>;
};

function isValidSlug(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 80;
}

export async function GET(request: Request, context: { params: Promise<RouteParams> }) {
  const { workspaceSlug, storeSlug, productId } = await context.params;
  if (!isValidSlug(workspaceSlug) || !isValidSlug(storeSlug)
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId)) {
    return new NextResponse(null, { status: 404 });
  }

  try {
    // Public catalog RPC is the authority for whether the store and item are visible
    // (active store, active channel, active product, supported currency and stock).
    const publicClient = await createSupabaseServerClient();
    const { data: catalogData, error: catalogError } = await publicClient.rpc('get_commerce_storefront', {
      p_workspace_slug: workspaceSlug,
      p_store_slug: storeSlug
    });

    if (catalogError || !catalogData) return new NextResponse(null, { status: 404 });
    const catalog = catalogData as PublicCatalog;
    if (!Array.isArray(catalog.products) || !catalog.products.some((product) => product.id === productId)) {
      return new NextResponse(null, { status: 404 });
    }

    if (!getCommerceSupabaseAdminSecret()) {
      return new NextResponse(null, { status: 404 });
    }

    const admin = createCommerceAdminClient();
    const { data: workspace } = await admin
      .from('commerce_workspaces')
      .select('id')
      .eq('slug', workspaceSlug)
      .maybeSingle();
    if (!workspace) return new NextResponse(null, { status: 404 });

    const { data: product } = await admin
      .from('commerce_products')
      .select('media_object_path')
      .eq('id', productId)
      .eq('workspace_id', workspace.id)
      .eq('status', 'active')
      .maybeSingle();

    if (!product?.media_object_path) return new NextResponse(null, { status: 404 });

    const expectedVersion = getStorefrontProductMediaVersion(productId, product.media_object_path);
    const requestedVersion = new URL(request.url).searchParams.get('v');
    if (requestedVersion && requestedVersion !== expectedVersion) return new NextResponse(null, { status: 404 });

    const { data: image, error: downloadError } = await admin.storage
      .from(PRODUCT_MEDIA_BUCKET)
      .download(product.media_object_path);
    if (downloadError || !image) return new NextResponse(null, { status: 404 });

    const extension = product.media_object_path.split('.').at(-1)?.toLowerCase();
    const contentType = extension === 'jpg' ? 'image/jpeg'
      : extension === 'png' ? 'image/png'
      : extension === 'webp' ? 'image/webp'
      : null;
    if (!contentType) return new NextResponse(null, { status: 404 });

    return new Response(image, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(image.size),
        'Cache-Control': requestedVersion === expectedVersion
          ? 'public, max-age=300, s-maxage=3600, stale-while-revalidate=300'
          : 'public, max-age=30, s-maxage=60, stale-while-revalidate=60',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-site'
      }
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
