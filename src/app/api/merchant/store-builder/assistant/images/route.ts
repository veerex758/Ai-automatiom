import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { canManageStores, type MerchantRole } from '@/lib/merchant-permissions';
import { getActiveWorkspaceMembership } from '@/lib/merchant-workspace';
import { inspectProductImage, sanitizeProductImage } from '@/lib/product-media';
import {
  STORE_BUILDER_AI_IMAGE_BUCKET,\n  createStoreBuilderAiImageRegistryRecord,
  MAX_STORE_BUILDER_AI_IMAGE_BYTES,
  getStoreBuilderAiImageExtension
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

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, {
    status,
    headers: { 'Cache-Control': 'no-store' }
  });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Cross-origin image uploads are not allowed.', 403);
  const declaredLength = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declaredLength) && declaredLength > MAX_STORE_BUILDER_AI_IMAGE_BYTES + 64 * 1024) {
    return jsonError('Each AI product image must be no larger than 4 MB.', 413);
  }

  let supabase;
  try { supabase = await createSupabaseServerClient(); }
  catch { return jsonError('Commerce authentication is temporarily unavailable.', 503); }
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return jsonError('Sign in to upload product images.', 401);

  let form: FormData;
  try { form = await request.formData(); }
  catch { return jsonError('The image upload could not be read.', 400); }

  const storeId = String(form.get('store_id') ?? '');
  const file = form.get('file');
  if (!UUID.test(storeId) || !(file instanceof File)) {
    return jsonError('Choose an image and a valid store.', 400);
  }
  if (file.size < 24 || file.size > MAX_STORE_BUILDER_AI_IMAGE_BYTES) {
    return jsonError('Each AI product image must be between 24 bytes and 4 MB.', 413);
  }

  let activeWorkspace;
  try { activeWorkspace = await getActiveWorkspaceMembership(supabase, user.id); }
  catch { return jsonError('Your active business could not be verified.', 503); }
  const membership = activeWorkspace.membership;
  if (!membership || !canManageStores(membership.role as MerchantRole)) {
    return jsonError('Only workspace owners and admins can upload Store Builder images.', 403);
  }

  const admin = createCommerceAdminClient();
  const { data: store, error: storeError } = await admin.from('commerce_stores')
    .select('id,workspace_id')
    .eq('id', storeId)
    .eq('workspace_id', membership.workspace_id)
    .maybeSingle();
  if (storeError || !store) return jsonError('The selected store is not available in this business.', 404);

  const original = new Uint8Array(await file.arrayBuffer());
  const inspected = inspectProductImage(original, file.type);
  if (!inspected) {
    return jsonError('Use a genuine JPEG, PNG or WebP image up to 4096 × 4096 pixels.', 415);
  }
  const sanitized = sanitizeProductImage(original, inspected.contentType);
  if (!sanitized || !inspectProductImage(sanitized, inspected.contentType)) {
    return jsonError('This product image could not be safely processed.', 415);
  }

  const folder = store.workspace_id + '/' + store.id;

  // Expired, unconsumed staging images are cleaned on the next upload for this store.
  const { data: stagedRecords, error: expiryQueryError } = await admin
    .from('commerce_ai_staged_images')
    .select('id,object_path,expires_at,consumed_at')
    .eq('workspace_id', store.workspace_id)
    .eq('store_id', store.id)
    .limit(100);
  if (expiryQueryError) return jsonError('AI image staging is temporarily unavailable.', 503);
  const cleanupRecords = (stagedRecords ?? []).filter(item =>
    item.consumed_at !== null || Date.parse(item.expires_at) <= Date.now()
  );
  if (cleanupRecords.length) {
    const cleanupPaths = cleanupRecords.map(item => item.object_path);
    const { error: expiryRemoveError } = await admin.storage
      .from(STORE_BUILDER_AI_IMAGE_BUCKET).remove(cleanupPaths);
    if (expiryRemoveError) return jsonError('Expired AI image storage could not be cleaned safely.', 503);
    const { error: expiryDeleteError } = await admin.from('commerce_ai_staged_images')
      .delete().in('id', cleanupRecords.map(item => item.id));
    if (expiryDeleteError) return jsonError('Expired AI image records could not be cleaned safely.', 503);
  }

  const { data: existing, error: listError } = await admin.storage
    .from(STORE_BUILDER_AI_IMAGE_BUCKET)
    .list(folder, { limit: 100 });
  if (listError) return jsonError('Private AI image storage is temporarily unavailable.', 503);
  if ((existing ?? []).length >= 12) {
    return jsonError('This store has reached its 12-image AI staging allowance. Remove or use existing images before uploading more.', 429);
  }

  const extension = getStoreBuilderAiImageExtension(inspected.contentType);
  if (!extension) return jsonError('This image format is not supported.', 415);
  const assetId = crypto.randomUUID();
  const objectPath = folder + '/' + assetId + '.' + extension;
  const { error: uploadError } = await admin.storage.from(STORE_BUILDER_AI_IMAGE_BUCKET).upload(objectPath, sanitized, {
    contentType: inspected.contentType,
    cacheControl: '300',
    upsert: false
  });
  if (uploadError) return jsonError('The image could not be stored privately. Check the AI image staging migration.', 503);

  const { error: registryError } = await admin.from('commerce_ai_staged_images').insert(
    createStoreBuilderAiImageRegistryRecord({
      assetId,
      workspaceId: store.workspace_id,
      storeId: store.id,
      objectPath,
      contentType: inspected.contentType,
      fileSize: sanitized.byteLength,
      createdBy: user.id
    })
  );
  if (registryError) {
    await admin.storage.from(STORE_BUILDER_AI_IMAGE_BUCKET).remove([objectPath]);
    return jsonError('The image could not be registered to this store. Please retry the upload.', 503);
  }

  return NextResponse.json({
    asset_id: assetId,
    content_type: inspected.contentType,
    extension,
    size_bytes: sanitized.byteLength
  }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}
