import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { canManageStores } from '@/lib/merchant-permissions';
import { getActiveWorkspaceMembership } from '@/lib/merchant-workspace';
import { normalizeProductCategory, parseProductTags } from '@/lib/catalogue-taxonomy';
import { formatMinorAmount } from '@/lib/money';
import { inspectProductImage, sanitizeProductImage, PRODUCT_MEDIA_BUCKET } from '@/lib/product-media';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

function responseError(message: string, status: number) {
  return NextResponse.json({ error: message }, {
    status,
    headers: { 'Cache-Control': 'no-store' }
  });
}

function sameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function parseMinorAmount(value: string): number | null {
  const normalized = value.trim();
  if (!/^\\d{1,12}(?:\\.\\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ''] = normalized.split('.');
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(minor) && minor >= 0 ? minor : null;
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return responseError('Cross-origin product draft requests are not allowed.', 403);

  const declaredLength = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES + 128 * 1024) {
    return responseError('The product draft request is too large. Product photos must be no larger than 4 MB.', 413);
  }

  let supabase;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return responseError('Commerce authentication is temporarily unavailable.', 503);
  }

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return responseError('Sign in before confirming a product draft.', 401);

  let activeWorkspace;
  try {
    activeWorkspace = await getActiveWorkspaceMembership(supabase, user.id);
  } catch {
    return responseError('Your active Commerce workspace could not be verified.', 503);
  }
  const membership = activeWorkspace.membership;
  if (!membership || !canManageStores(membership.role)) {
    return responseError('Only workspace owners and admins can confirm Store Builder product drafts.', 403);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return responseError('A valid product draft form is required.', 400);
  }

  const storeId = String(form.get('store_id') ?? '');
  const title = String(form.get('title') ?? '').trim();
  const variantTitle = String(form.get('variant_title') ?? 'Default').trim();
  const description = String(form.get('description') ?? '').trim();
  const categoryInput = String(form.get('category') ?? '').trim();
  const category = normalizeProductCategory(categoryInput);
  const tagsInput = String(form.get('tags') ?? '');
  const tags = parseProductTags(tagsInput);
  const sku = String(form.get('sku') ?? '').trim();
  const priceMinor = parseMinorAmount(String(form.get('price') ?? ''));
  const costMinor = parseMinorAmount(String(form.get('cost') ?? ''));
  const stockText = String(form.get('initial_stock') ?? '');
  const initialStock = Number(stockText);
  const locationId = String(form.get('location_id') ?? '');
  const imageValue = form.get('image');
  const image = imageValue instanceof File && imageValue.size > 0 ? imageValue : null;

  if (!UUID.test(storeId)) return responseError('Choose a valid store.', 400);
  if (title.length < 2 || title.length > 200) return responseError('Enter a product name between 2 and 200 characters.', 400);
  if (variantTitle.length < 1 || variantTitle.length > 120) return responseError('Enter a variant name between 1 and 120 characters.', 400);
  if (description.length < 20 || description.length > 5000) return responseError('Review a product description of at least 20 characters.', 400);
  if (category === undefined || tags === undefined) return responseError('Check the product category and tags.', 400);
  if (sku.length > 80) return responseError('SKU must be no longer than 80 characters.', 400);
  if (priceMinor === null) return responseError('Enter a valid selling price in the store currency.', 400);
  if (costMinor === null) return responseError('Enter a valid unit cost in the store currency.', 400);
  if (!/^(0|[1-9]\\d*)$/.test(stockText) || !Number.isSafeInteger(initialStock) || initialStock < 0 || initialStock > 2147483647) {
    return responseError('Enter a valid opening stock quantity (zero or greater).', 400);
  }
  if (!UUID.test(locationId)) return responseError('Choose a stock location.', 400);
  if (imageValue !== null && !(imageValue instanceof File)) return responseError('Choose a valid product photo.', 400);
  if (image && (image.size < 24 || image.size > MAX_IMAGE_BYTES)) {
    return responseError('Product photos must be no larger than 4 MB.', 413);
  }

  const { data: store, error: storeError } = await supabase
    .from('commerce_stores')
    .select('id,workspace_id')
    .eq('id', storeId)
    .eq('workspace_id', membership.workspace_id)
    .maybeSingle();
  if (storeError || !store) return responseError('The store is not available in your active workspace.', 404);

  let admin: ReturnType<typeof createCommerceAdminClient> | null = null;
  let imagePath: string | null = null;
  let imageType: ReturnType<typeof inspectProductImage> = null;
  let sanitizedImage: Uint8Array | null = null;
  if (image) {
    try {
      admin = createCommerceAdminClient();
    } catch {
      return responseError('Private product media storage is not configured in this Commerce environment.', 503);
    }
    const original = new Uint8Array(await image.arrayBuffer());
    imageType = inspectProductImage(original, image.type);
    if (!imageType) return responseError('Use a valid JPEG, PNG or WebP product photo up to 4096 × 4096 pixels.', 415);
    sanitizedImage = sanitizeProductImage(original, imageType.contentType);
    if (!sanitizedImage || !inspectProductImage(sanitizedImage, imageType.contentType)) {
      return responseError('The product photo could not be safely processed.', 415);
    }
  }

  const productId = randomUUID();
  if (image && imageType && sanitizedImage) {
    const assetId = randomUUID();
    imagePath = membership.workspace_id + '/' + productId + '/' + assetId + '.' + imageType.extension;
    const { error: uploadError } = await admin!.storage.from(PRODUCT_MEDIA_BUCKET).upload(imagePath, sanitizedImage, {
      contentType: imageType.contentType,
      cacheControl: '31536000',
      upsert: false
    });
    if (uploadError) {
      return responseError('The private product photo could not be stored. No product draft was created.', 503);
    }
  }

  const { data: created, error: createError } = await supabase.rpc('create_commerce_store_builder_product_draft', {
    p_workspace_id: membership.workspace_id,
    p_store_id: store.id,
    p_product_id: productId,
    p_title: title,
    p_variant_title: variantTitle,
    p_description: description,
    p_category: category,
    p_tags: tags,
    p_sku: sku || null,
    p_price_minor: priceMinor,
    p_cost_minor: costMinor,
    p_initial_stock: initialStock,
    p_location_id: locationId,
    p_media_object_path: imagePath
  });

  if (createError || !created || typeof created !== 'object') {
    if (imagePath && admin) await admin.storage.from(PRODUCT_MEDIA_BUCKET).remove([imagePath]);
    return responseError('The private product draft could not be created. Existing catalogue and inventory data were left unchanged.', 503);
  }

  const payload = created as { product_id?: string; variant_id?: string; status?: string; currency?: string };
  if (payload.product_id !== productId || !payload.variant_id || payload.status !== 'draft' || !payload.currency) {
    if (imagePath && admin) await admin.storage.from(PRODUCT_MEDIA_BUCKET).remove([imagePath]);
    return responseError('Commerce returned an invalid product draft confirmation.', 502);
  }

  return NextResponse.json({
    product: {
      id: productId,
      title,
      description,
      category,
      tags,
      status: 'draft',
      imageUrl: imagePath ? '/api/merchant/storefront-product-media/' + store.id + '/' + productId : null,
      variants: [{
        id: payload.variant_id,
        title: variantTitle,
        price: formatMinorAmount(priceMinor, payload.currency),
        optionValues: {}
      }]
    },
    message: 'Private product draft created. It is available in the Store Builder preview, but is not active or published.'
  }, {
    status: 201,
    headers: { 'Cache-Control': 'no-store' }
  });
}
