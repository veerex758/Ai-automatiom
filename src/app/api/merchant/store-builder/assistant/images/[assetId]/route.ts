import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { canManageStores, type MerchantRole } from '@/lib/merchant-permissions';
import { getActiveWorkspaceMembership } from '@/lib/merchant-workspace';
import { inspectProductImage } from '@/lib/product-media';
import {
  STORE_BUILDER_AI_IMAGE_BUCKET,
  getStoreBuilderAiImageContentType,
  getStoreBuilderAiImageObjectPath
} from '@/lib/store-builder-images';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch { return false; }
}

async function authorizeStore(storeId: string) {
  if (!UUID.test(storeId)) return { error: NextResponse.json({ error: 'Store not found.' }, { status: 404 }) };
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { error: NextResponse.json({ error: 'Sign in to access AI product images.' }, { status: 401 }) };

  let activeWorkspace;
  try { activeWorkspace = await getActiveWorkspaceMembership(supabase, user.id); }
  catch { return { error: NextResponse.json({ error: 'Your active business could not be verified.' }, { status: 503 }) }; }
  const membership = activeWorkspace.membership;
  if (!membership || !canManageStores(membership.role as MerchantRole)) {
    return { error: NextResponse.json({ error: 'Only workspace owners and admins can access AI product images.' }, { status: 403 }) };
  }

  const admin = createCommerceAdminClient();
  const { data: store, error: storeError } = await admin.from('commerce_stores')
    .select('id,workspace_id').eq('id', storeId).eq('workspace_id', membership.workspace_id).maybeSingle();
  if (storeError || !store) return { error: NextResponse.json({ error: 'Store not found.' }, { status: 404 }) };
  return { admin, store, user };
}

export async function GET(request: Request, context: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await context.params;
  const url = new URL(request.url);
  const storeId = url.searchParams.get('store_id') ?? '';
  if (!UUID.test(assetId) || !UUID.test(storeId)) return new Response(null, { status: 404 });

  try {
    const authorized = await authorizeStore(storeId);
    if ('error' in authorized) return authorized.error;
    const { admin, store, user } = authorized;
    const { data: staged, error: stagedError } = await admin.from('commerce_ai_staged_images')
      .select('object_path,content_type,file_size,expires_at,consumed_at')
      .eq('id', assetId)
      .eq('workspace_id', store.workspace_id)
      .eq('store_id', store.id)
      .eq('created_by', user.id)
      .is('consumed_at', null)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();
    if (stagedError || !staged) return new Response(null, { status: 404 });
    const extension = staged.object_path.split('.').at(-1) ?? '';
    const contentType = getStoreBuilderAiImageContentType(extension);
    const objectPath = getStoreBuilderAiImageObjectPath(store.workspace_id, store.id, assetId, extension);
    if (!contentType || !objectPath || objectPath !== staged.object_path || contentType !== staged.content_type) {
      return new Response(null, { status: 404 });
    }

    const { data: image, error: downloadError } = await admin.storage.from(STORE_BUILDER_AI_IMAGE_BUCKET).download(objectPath);
    if (downloadError || !image || image.size !== staged.file_size || image.size > 4 * 1024 * 1024) return new Response(null, { status: 404 });
    const bytes = new Uint8Array(await image.arrayBuffer());
    const inspected = inspectProductImage(bytes, contentType);
    if (!inspected) return new Response(null, { status: 404 });
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-site'
      }
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ assetId: string }> }) {
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: 'Cross-origin image deletion is not allowed.' }, { status: 403 });
  }
  const { assetId } = await context.params;
  const url = new URL(request.url);
  const storeId = url.searchParams.get('store_id') ?? '';
  if (!UUID.test(assetId) || !UUID.test(storeId)) return NextResponse.json({ error: 'Image not found.' }, { status: 404 });

  try {
    const authorized = await authorizeStore(storeId);
    if ('error' in authorized) return authorized.error;
    const { admin, store, user } = authorized;
    const { data: staged, error: stagedError } = await admin.from('commerce_ai_staged_images')
      .select('id,object_path')
      .eq('id', assetId)
      .eq('workspace_id', store.workspace_id)
      .eq('store_id', store.id)
      .eq('created_by', user.id)
      .is('consumed_at', null)
      .maybeSingle();
    if (stagedError) return NextResponse.json({ error: 'Private AI image storage is unavailable.' }, { status: 503 });
    if (!staged) return NextResponse.json({ deleted: true }, { headers: { 'Cache-Control': 'no-store' } });
    const extension = staged.object_path.split('.').at(-1) ?? '';
    const objectPath = getStoreBuilderAiImageObjectPath(store.workspace_id, store.id, assetId, extension);
    if (!objectPath || objectPath !== staged.object_path) return NextResponse.json({ error: 'Image not found.' }, { status: 404 });
    const { error: removeError } = await admin.storage.from(STORE_BUILDER_AI_IMAGE_BUCKET).remove([objectPath]);
    if (removeError) return NextResponse.json({ error: 'The staged image could not be removed.' }, { status: 503 });
    const { error: deleteError } = await admin.from('commerce_ai_staged_images').delete().eq('id', staged.id);
    if (deleteError) return NextResponse.json({ error: 'The image was removed but its staging record could not be cleared.' }, { status: 503 });
    return NextResponse.json({ deleted: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'The staged image could not be removed.' }, { status: 503 });
  }
}
