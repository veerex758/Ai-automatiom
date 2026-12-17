import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { canManageStores } from '@/lib/merchant-permissions';
import { getStorefrontDraftTheme, getStorefrontTheme } from '@/lib/storefront-theme';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BUCKET = 'commerce-storefront-media';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

type Params = { workspaceSlug: string; storeSlug: string; assetId: string };

function referencesAsset(theme: ReturnType<typeof getStorefrontTheme>, assetId: string): boolean {
  return theme.brand.logoAssetId === assetId
    || theme.sections.some((section) => section.imageAssetId === assetId);
}

export async function GET(_request: Request, context: { params: Promise<Params> }) {
  const { workspaceSlug, storeSlug, assetId } = await context.params;
  if (!SLUG.test(workspaceSlug) || !SLUG.test(storeSlug) || !UUID.test(assetId)) {
    return new NextResponse(null, { status: 404 });
  }

  try {
    const admin = createCommerceAdminClient();
    const [{ data: workspace }, { data: store }] = await Promise.all([
      admin.from('commerce_workspaces').select('id').eq('slug', workspaceSlug).maybeSingle(),
      admin.from('commerce_stores').select('id,workspace_id,status').eq('slug', storeSlug).maybeSingle()
    ]);
    if (!workspace || !store || store.workspace_id !== workspace.id) return new NextResponse(null, { status: 404 });

    const { data: channel } = await admin.from('commerce_sales_channels')
      .select('settings').eq('workspace_id', workspace.id).eq('kind', 'online_store').maybeSingle();
    const settings = channel?.settings;
    const publishedTheme = getStorefrontTheme(settings, store.id);
    const draftTheme = getStorefrontDraftTheme(settings, store.id);
    const isPublishedAsset = referencesAsset(publishedTheme, assetId);
    let isDraftAsset = referencesAsset(draftTheme, assetId) && !isPublishedAsset;

    if (isPublishedAsset) {
      const publicClient = await createSupabaseServerClient();
      const { data: catalog } = await publicClient.rpc('get_commerce_storefront', {
        p_workspace_slug: workspaceSlug,
        p_store_slug: storeSlug
      });
      if (!catalog || store.status !== 'active') return new NextResponse(null, { status: 404 });
    } else if (isDraftAsset) {
      const supabase = await createSupabaseServerClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return new NextResponse(null, { status: 404 });
      const { data: membership } = await supabase.from('commerce_workspace_members')
        .select('role').eq('workspace_id', workspace.id).eq('user_id', user.id).maybeSingle();
      if (!membership || !canManageStores(membership.role)) isDraftAsset = false;
    }

    if (!isPublishedAsset && !isDraftAsset) return new NextResponse(null, { status: 404 });
    const objectPath = workspace.id + '/' + store.id + '/' + assetId;
    const { data: image, error } = await admin.storage.from(BUCKET).download(objectPath);
    if (error || !image) return new NextResponse(null, { status: 404 });
    const contentType = image.type.toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) return new NextResponse(null, { status: 404 });

    return new Response(image, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(image.size),
        'Cache-Control': isPublishedAsset ? 'public, max-age=300, stale-while-revalidate=600' : 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-site'
      }
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
