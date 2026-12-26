import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { canManageStores } from '@/lib/merchant-permissions';
import { getActiveWorkspaceMembership } from '@/lib/merchant-workspace';
import { inspectProductImage, sanitizeProductImage } from '@/lib/product-media';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BUCKET = 'commerce-storefront-media';
const MAX_BYTES = 4 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const declaredLength = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BYTES + 64 * 1024) {
    return NextResponse.json({ error: 'The image upload is too large.' }, { status: 413 });
  }
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: 'Sign in to upload storefront images.' }, { status: 401 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: 'The image upload could not be read.' }, { status: 400 });
  }

  const storeId = String(form.get('store_id') ?? '');
  const file = form.get('file');
  if (!UUID.test(storeId) || !(file instanceof File)) {
    return NextResponse.json({ error: 'Choose an image and a valid store.' }, { status: 400 });
  }
  if (file.size < 24 || file.size > MAX_BYTES) {
    return NextResponse.json({ error: 'Images must be no larger than 4 MB.' }, { status: 413 });
  }

  const original = new Uint8Array(await file.arrayBuffer());
  const inspected = inspectProductImage(original, file.type);
  if (!inspected) return NextResponse.json({ error: 'Use a valid JPEG, PNG or WebP image up to 4096 × 4096 pixels.' }, { status: 415 });
  const sanitized = sanitizeProductImage(original, inspected.contentType);
  if (!sanitized || !inspectProductImage(sanitized, inspected.contentType)) {
    return NextResponse.json({ error: 'This image could not be safely processed.' }, { status: 415 });
  }

  const admin = createCommerceAdminClient();
  const { data: store } = await admin.from('commerce_stores')
    .select('id,workspace_id').eq('id', storeId).maybeSingle();
  if (!store) return NextResponse.json({ error: 'Store not found.' }, { status: 404 });

  let activeWorkspace;
  try { activeWorkspace = await getActiveWorkspaceMembership(supabase, user.id); }
  catch { return NextResponse.json({ error: 'Your active business could not be verified.' }, { status: 503 }); }
  const membership = activeWorkspace.membership;
  if (!membership || membership.workspace_id !== store.workspace_id || !canManageStores(membership.role)) {
    return NextResponse.json({ error: 'Only owners and admins in the active business can upload storefront images.' }, { status: 403 });
  }

  const folder = store.workspace_id + '/' + store.id;
  const { data: existingAssets, error: listError } = await admin.storage.from(BUCKET).list(folder, { limit: 100 });
  if (listError) return NextResponse.json({ error: 'Store media storage is temporarily unavailable.' }, { status: 503 });
  if ((existingAssets ?? []).length >= 100) {
    return NextResponse.json({ error: 'This store has reached its 100-image storage limit.' }, { status: 429 });
  }

  const assetId = crypto.randomUUID();
  const objectPath = store.workspace_id + '/' + store.id + '/' + assetId;
  const { error: uploadError } = await admin.storage.from(BUCKET).upload(objectPath, sanitized, {
    contentType: inspected.contentType,
    cacheControl: '31536000',
    upsert: false
  });
  if (uploadError) return NextResponse.json({ error: 'The image could not be stored. Confirm the storefront media migration is applied.' }, { status: 503 });

  return NextResponse.json({ asset_id: assetId, content_type: inspected.contentType }, {
    status: 201,
    headers: { 'Cache-Control': 'no-store' }
  });
}
