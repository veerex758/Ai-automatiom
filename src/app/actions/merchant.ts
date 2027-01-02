'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { parseMajorAmount } from '@/lib/money';
import { getConfiguredPaymentProviderSecret } from '@/lib/payments/config';
import { canManageCatalogue, canManageOrders, canManagePayments, canOperatePos, canManageStores } from '@/lib/merchant-permissions';
import { createCommerceProviderReference } from '@/lib/payments/references';
import { getCommerceSiteUrl } from '@/lib/site-url';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { randomUUID } from 'node:crypto';
import { createShipmentHandoffCodeHash } from '@/lib/logistics/handoff-otp';
import { inspectProductImage, sanitizeProductImage, MAX_PRODUCT_IMAGE_BYTES, PRODUCT_MEDIA_BUCKET } from '@/lib/product-media';
import { STORE_BUILDER_AI_IMAGE_BUCKET, getStoreBuilderAiImageContentType, getStoreBuilderAiImageObjectPath } from '@/lib/store-builder-images';
import { makeCatalogueSlug, normalizeProductCategory, parseProductTags } from '@/lib/catalogue-taxonomy';
import { parseProductVariantOptions } from '@/lib/catalogue-options';
import { verifyStorefrontThemeMediaOwnership } from '@/lib/storefront-media-ownership';
import {
  createStorefrontThemeRevisionSettings,
  getStorefrontDraftTheme,
  getStorefrontTheme,
  getStorefrontThemeConcurrencyState,
  parseStorefrontThemeJson,
  publishStorefrontThemeSettings,
  restoreStorefrontThemeRevisionSettings,
  summarizeStorefrontThemeChanges,
  updateStorefrontThemeSettings
} from '@/lib/storefront-theme';

function field(formData: FormData, name: string) {
  return String(formData.get(name) ?? '').trim();
}



function parseShippingWeight(value: string): number | null | undefined {
  if (!value) return null;
  if (!/^(?:\d+)(?:\.\d{1,3})?$/.test(value)) return undefined;
  const weight = Number(value);
  return Number.isFinite(weight) && weight > 0 && weight <= 1000 ? weight : undefined;
}

export async function createProductAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/products?error=permission');
  const aiProductDraft = field(formData, 'ai_product_draft') === 'true';
  const aiImageAssetId = field(formData, 'ai_image_asset_id');
  const aiStoreId = field(formData, 'ai_store_id');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ((aiImageAssetId || aiStoreId) && (!aiProductDraft || !uuid.test(aiImageAssetId) || !uuid.test(aiStoreId))) {
    redirect('/products/new?error=ai_image');
  }

  let stagedProductImage: {
    id: string;
    objectPath: string;
    contentType: string;
    bytes: Uint8Array;
    extension: string;
  } | null = null;
  let aiAdmin: ReturnType<typeof createCommerceAdminClient> | null = null;
  if (aiImageAssetId) {
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) redirect('/products/new?error=ai_image');
    const { data: ownedStore, error: ownedStoreError } = await supabase.from('commerce_stores')
      .select('id')
      .eq('id', aiStoreId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();
    if (ownedStoreError || !ownedStore) redirect('/products/new?error=ai_image');

    aiAdmin = createCommerceAdminClient();
    const { data: staged, error: stagedError } = await aiAdmin.from('commerce_ai_staged_images')
      .select('id,object_path,content_type,file_size,expires_at,consumed_at')
      .eq('id', aiImageAssetId)
      .eq('workspace_id', workspace.id)
      .eq('store_id', aiStoreId)
      .eq('created_by', user.id)
      .is('consumed_at', null)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();
    if (stagedError || !staged) redirect('/products/new?error=ai_image');

    const extension = staged.object_path.split('.').at(-1) ?? '';
    const expectedPath = getStoreBuilderAiImageObjectPath(workspace.id, aiStoreId, aiImageAssetId, extension);
    const expectedContentType = getStoreBuilderAiImageContentType(extension);
    if (!expectedPath || staged.object_path !== expectedPath || !expectedContentType
      || staged.content_type !== expectedContentType || staged.file_size < 24 || staged.file_size > MAX_PRODUCT_IMAGE_BYTES) {
      redirect('/products/new?error=ai_image');
    }
    const { data: image, error: downloadError } = await aiAdmin.storage
      .from(STORE_BUILDER_AI_IMAGE_BUCKET).download(staged.object_path);
    if (downloadError || !image || image.size !== staged.file_size || image.size > MAX_PRODUCT_IMAGE_BYTES) {
      redirect('/products/new?error=ai_image');
    }
    const original = new Uint8Array(await image.arrayBuffer());
    const inspected = inspectProductImage(original, image.type || expectedContentType);
    if (!inspected || inspected.contentType !== expectedContentType) redirect('/products/new?error=ai_image');
    const sanitized = sanitizeProductImage(original, inspected.contentType);
    if (!sanitized || !inspectProductImage(sanitized, inspected.contentType)) redirect('/products/new?error=ai_image');
    stagedProductImage = {
      id: staged.id,
      objectPath: staged.object_path,
      contentType: inspected.contentType,
      bytes: sanitized,
      extension: inspected.extension
    };
  }

  const title = field(formData, 'title');
  const description = field(formData, 'description');
  const sku = field(formData, 'sku');
  const priceMinor = parseMajorAmount(field(formData, 'price'));
  const costMinor = parseMajorAmount(field(formData, 'cost'));
  const initialStock = Number.parseInt(field(formData, 'initial_stock') || '0', 10);
  const locationId = field(formData, 'location_id');
  const categoryId = field(formData, 'category_id');
  const hasStructuredCategory = formData.has('category_id');
  const shippingWeight = parseShippingWeight(field(formData, 'shipping_weight_kg'));
  const category = normalizeProductCategory(field(formData, 'category'));
  const tags = parseProductTags(field(formData, 'tags'));

  if (category === undefined || tags === undefined || (categoryId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(categoryId))) redirect('/products/new?error=taxonomy_invalid');
  if (!title || priceMinor === null || costMinor === null || costMinor < 0 || shippingWeight === undefined
    || !Number.isInteger(initialStock) || initialStock < 0 || !locationId) {
    redirect('/products/new?error=invalid');
  }

  const { data: productId, error } = aiProductDraft
    ? await supabase.rpc('create_commerce_product_draft', {
        p_workspace_id: workspace.id,
        p_title: title,
        p_description: description || null,
        p_sku: sku || null,
        p_price_minor: priceMinor,
        p_initial_stock: initialStock,
        p_location_id: locationId
      })
    : await supabase.rpc('create_commerce_product', {
        p_workspace_id: workspace.id,
        p_title: title,
        p_description: description || null,
        p_sku: sku || null,
        p_price_minor: priceMinor,
        p_initial_stock: initialStock,
        p_location_id: locationId
      });

  if (error || !productId) redirect('/products/new?error=save');
  const { error: taxonomyError } = await supabase.from('commerce_products')
    .update({ category, tags })
    .eq('workspace_id', workspace.id)
    .eq('id', productId);
  if (taxonomyError) redirect('/products/new?error=taxonomy_save');
  if (hasStructuredCategory) {
    const { error: categoryAssignmentError } = await supabase.rpc('set_commerce_product_category', {
      p_workspace_id: workspace.id,
      p_product_id: productId,
      p_category_id: categoryId || null
    });
    if (categoryAssignmentError) redirect('/products/new?error=taxonomy_save');
  }
  const { data: defaultVariant, error: variantLookupError } = await supabase
    .from('commerce_product_variants')
    .select('id')
    .eq('workspace_id', workspace.id)
    .eq('product_id', productId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (variantLookupError || !defaultVariant) redirect('/products/new?error=variant_lookup');
  const { error: weightError } = await supabase
    .from('commerce_product_variants')
    .update({ shipping_weight_kg: shippingWeight, cost_minor: costMinor })
    .eq('workspace_id', workspace.id)
    .eq('id', defaultVariant.id);
  if (weightError) redirect('/products/new?error=shipping_weight');

  if (stagedProductImage && aiAdmin) {
    const productImagePath = `${workspace.id}/${productId}/${randomUUID()}.${stagedProductImage.extension}`;
    const { error: uploadError } = await supabase.storage.from(PRODUCT_MEDIA_BUCKET).upload(
      productImagePath,
      stagedProductImage.bytes,
      { cacheControl: '300', contentType: stagedProductImage.contentType, upsert: false }
    );
    if (uploadError) redirect('/products?created=1' + (aiProductDraft ? '&status=draft' : '') + '&ai_media=failed');

    const { error: attachError } = await supabase.rpc('set_commerce_product_media', {
      p_workspace_id: workspace.id,
      p_product_id: productId,
      p_media_object_path: productImagePath
    });
    if (attachError) {
      await supabase.storage.from(PRODUCT_MEDIA_BUCKET).remove([productImagePath]);
      redirect('/products?created=1' + (aiProductDraft ? '&status=draft' : '') + '&ai_media=failed');
    }

    const { error: consumeError } = await aiAdmin.from('commerce_ai_staged_images')
      .update({ consumed_at: new Date().toISOString() })
      .eq('id', stagedProductImage.id)
      .eq('workspace_id', workspace.id)
      .eq('store_id', aiStoreId)
      .is('consumed_at', null);
    if (consumeError) {
      await supabase.rpc('set_commerce_product_media', {
        p_workspace_id: workspace.id,
        p_product_id: productId,
        p_media_object_path: null
      });
      await supabase.storage.from(PRODUCT_MEDIA_BUCKET).remove([productImagePath]);
      redirect('/products?created=1' + (aiProductDraft ? '&status=draft' : '') + '&ai_media=failed');
    }

    // The consumed registry record prevents re-use even if private-object cleanup fails.
    const { error: stagedRemoveError } = await aiAdmin.storage
      .from(STORE_BUILDER_AI_IMAGE_BUCKET).remove([stagedProductImage.objectPath]);
    if (!stagedRemoveError) {
      await aiAdmin.from('commerce_ai_staged_images').delete()
        .eq('id', stagedProductImage.id)
        .eq('workspace_id', workspace.id)
        .eq('store_id', aiStoreId);
    }
  }

  revalidatePath('/products');
  revalidatePath('/inventory');
  revalidatePath('/dashboard');
  revalidatePath('/stores');
  redirect('/products?created=1' + (aiProductDraft ? '&status=draft' : ''));
}



export async function createProductVariantAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/products?error=permission');

  const productId = field(formData, 'product_id');
  const title = field(formData, 'variant_title');
  const sku = field(formData, 'variant_sku');
  const locationId = field(formData, 'location_id');
  const priceMinor = parseMajorAmount(field(formData, 'variant_price'));
  const costMinor = parseMajorAmount(field(formData, 'variant_cost'));
  const initialStock = Number(field(formData, 'initial_stock') || '0');
  const shippingWeight = parseShippingWeight(field(formData, 'shipping_weight_kg'));
  const optionValues = parseProductVariantOptions(field(formData, 'option_values'));
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuid.test(productId) || !uuid.test(locationId)
    || title.length < 1 || title.length > 120 || sku.length > 80
    || priceMinor === null || costMinor === null || costMinor < 0 || shippingWeight === undefined || !optionValues
    || !Number.isInteger(initialStock) || initialStock < 0 || initialStock > 2147483647) {
    redirect('/products?error=variant_invalid');
  }

  const { data: variantId, error } = await supabase.rpc('create_commerce_product_variant_with_options', {
    p_workspace_id: workspace.id,
    p_product_id: productId,
    p_title: title,
    p_sku: sku || null,
    p_price_minor: priceMinor,
    p_location_id: locationId,
    p_initial_stock: initialStock,
    p_option_values: optionValues
  });

  if (error || !variantId) redirect('/products?error=variant');
  const { error: weightError } = await supabase
    .from('commerce_product_variants')
    .update({ shipping_weight_kg: shippingWeight, cost_minor: costMinor })
    .eq('workspace_id', workspace.id)
    .eq('id', variantId);
  if (weightError) redirect('/products?error=shipping_weight');
  revalidatePath('/products');
  revalidatePath('/inventory');
  revalidatePath('/dashboard');
  revalidatePath('/stores');
  redirect('/products?variant=created');
}

export async function updateProductVariantAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/products?error=permission');

  const productId = field(formData, 'product_id');
  const variantId = field(formData, 'variant_id');
  const title = field(formData, 'variant_title');
  const sku = field(formData, 'variant_sku');
  const priceMinor = parseMajorAmount(field(formData, 'variant_price'));
  const costMinor = parseMajorAmount(field(formData, 'variant_cost'));
  const shippingWeight = parseShippingWeight(field(formData, 'shipping_weight_kg'));
  const optionValues = parseProductVariantOptions(field(formData, 'option_values'));
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuid.test(productId) || !uuid.test(variantId)
    || title.length < 1 || title.length > 120 || sku.length > 80 || priceMinor === null || costMinor === null || costMinor < 0 || shippingWeight === undefined || !optionValues) {
    redirect('/products?error=variant_invalid');
  }

  const { error } = await supabase.rpc('update_commerce_product_variant_with_options', {
    p_workspace_id: workspace.id,
    p_product_id: productId,
    p_variant_id: variantId,
    p_title: title,
    p_sku: sku || null,
    p_price_minor: priceMinor,
    p_option_values: optionValues
  });

  if (error) redirect('/products?error=variant');
  const { error: weightError } = await supabase
    .from('commerce_product_variants')
    .update({ shipping_weight_kg: shippingWeight, cost_minor: costMinor })
    .eq('workspace_id', workspace.id)
    .eq('product_id', productId)
    .eq('id', variantId);
  if (weightError) redirect('/products?error=shipping_weight');
  revalidatePath('/products');
  revalidatePath('/inventory');
  revalidatePath('/stores');
  redirect('/products?variant=updated');
}

export async function uploadProductMediaAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/products?error=permission');

  const productId = field(formData, 'product_id');
  const image = formData.get('image');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId)
    || !(image instanceof File)
    || image.size < 24
    || image.size > MAX_PRODUCT_IMAGE_BYTES) {
    redirect('/products?error=media_invalid');
  }

  const { data: product, error: productError } = await supabase
    .from('commerce_products')
    .select('id')
    .eq('id', productId)
    .eq('workspace_id', workspace.id)
    .maybeSingle();
  if (productError || !product) redirect('/products?error=media_product');

  const bytes = new Uint8Array(await image.arrayBuffer());
  const imageInfo = inspectProductImage(bytes, image.type);
  if (!imageInfo) redirect('/products?error=media_invalid');

  const sanitizedBytes = sanitizeProductImage(bytes, imageInfo.contentType);
  if (!sanitizedBytes || !inspectProductImage(sanitizedBytes, imageInfo.contentType)) {
    redirect('/products?error=media_invalid');
  }

  const objectPath = `${workspace.id}/${productId}/${randomUUID()}.${imageInfo.extension}`;
  const { error: uploadError } = await supabase.storage
    .from(PRODUCT_MEDIA_BUCKET)
    .upload(objectPath, sanitizedBytes, {
      cacheControl: '300',
      contentType: imageInfo.contentType,
      upsert: false
    });

  if (uploadError) redirect('/products?error=media_upload');

  const { data: previousPath, error: mediaError } = await supabase.rpc('set_commerce_product_media', {
    p_workspace_id: workspace.id,
    p_product_id: productId,
    p_media_object_path: objectPath
  });

  if (mediaError) {
    await supabase.storage.from(PRODUCT_MEDIA_BUCKET).remove([objectPath]);
    redirect('/products?error=media_save');
  }

  let cleanupFailed = false;
  if (typeof previousPath === 'string' && previousPath.length > 0) {
    const { error } = await supabase.storage.from(PRODUCT_MEDIA_BUCKET).remove([previousPath]);
    cleanupFailed = Boolean(error);
  }

  revalidatePath('/products');
  revalidatePath('/s/' + workspace.slug);
  redirect('/products?media=uploaded' + (cleanupFailed ? '&cleanup=1' : ''));
}

export async function removeProductMediaAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/products?error=permission');

  const productId = field(formData, 'product_id');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId)) {
    redirect('/products?error=media_product');
  }

  const { data: previousPath, error } = await supabase.rpc('set_commerce_product_media', {
    p_workspace_id: workspace.id,
    p_product_id: productId,
    p_media_object_path: null
  });
  if (error) redirect('/products?error=media_save');

  let cleanupFailed = false;
  if (typeof previousPath === 'string' && previousPath.length > 0) {
    const { error: removeError } = await supabase.storage.from(PRODUCT_MEDIA_BUCKET).remove([previousPath]);
    cleanupFailed = Boolean(removeError);
  }

  revalidatePath('/products');
  redirect('/products?media=removed' + (cleanupFailed ? '&cleanup=1' : ''));
}

export async function createCustomerAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (role === 'cashier') redirect('/pos?error=permission');
  const fullName = field(formData, 'full_name');
  const email = field(formData, 'email').toLowerCase();
  const rawPhone = field(formData, 'phone');
  const phone = rawPhone.replace(/[\s().-]/g, '');

  if (!fullName && !email && !phone) redirect('/customers?error=invalid');
  if ((fullName && (fullName.length < 2 || fullName.length > 120)) || email.length > 254
    || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    || (phone && !/^\+[1-9]\d{7,14}$/.test(phone))) {
    redirect('/customers?error=invalid');
  }

  if (phone) {
    const emailName = email.split('@')[0] ?? '';
    const displayName = fullName || (emailName.length >= 2 ? emailName : 'Customer');
    const { error } = await supabase.rpc('get_or_create_commerce_customer', {
      p_workspace_id: workspace.id,
      p_full_name: displayName,
      p_email: email || null,
      p_phone: phone
    });
    if (error) redirect('/customers?error=save');
  } else {
    const { error } = await supabase.from('commerce_customers').insert({
      workspace_id: workspace.id,
      full_name: fullName || null,
      email: email || null,
      phone: null
    });
    if (error) redirect('/customers?error=save');
  }

  revalidatePath('/customers');
  revalidatePath('/dashboard');
  redirect('/customers?created=1');
}

export async function adjustInventoryAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/inventory?error=permission');
  const variantId = field(formData, 'variant_id');
  const locationId = field(formData, 'location_id');
  const delta = Number.parseInt(field(formData, 'delta'), 10);
  const reason = field(formData, 'reason');

  if (!variantId || !locationId || !Number.isInteger(delta) || delta === 0 || !reason) {
    redirect('/inventory?error=invalid');
  }

  const { error } = await supabase.rpc('adjust_commerce_inventory', {
    p_workspace_id: workspace.id,
    p_variant_id: variantId,
    p_location_id: locationId,
    p_delta: delta,
    p_reason: reason
  });

  if (error) redirect('/inventory?error=adjust');
  revalidatePath('/inventory');
  revalidatePath('/dashboard');
  redirect('/inventory?adjusted=1');
}

type StorefrontDraftInput = {
  storeId: string;
  theme: unknown;
  expectedState: unknown;
  revisionName?: string | null;
  revisionId?: string | null;
};

type StorefrontDraftResult =
  | { ok: true; expectedState: unknown; savedAt: string }
  | { ok: false; conflict?: boolean; message: string };

function isActionRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseExpectedStorefrontState(value: unknown): Record<string, unknown> | null {
  let parsed = value;
  if (typeof value === 'string') {
    if (value.length > 300_000) return null;
    try { parsed = JSON.parse(value); } catch { return null; }
  }
  if (!isActionRecord(parsed)
    || !Object.prototype.hasOwnProperty.call(parsed, 'published')
    || !Object.prototype.hasOwnProperty.call(parsed, 'draft')
    || !Array.isArray(parsed.history)
    || parsed.history.length > 20
    || (parsed.published !== null && !isActionRecord(parsed.published))
    || (parsed.draft !== null && !isActionRecord(parsed.draft))) return null;
  try {
    if (JSON.stringify(parsed).length > 300_000) return null;
  } catch {
    return null;
  }
  return parsed;
}

async function persistStorefrontThemeDraft(input: StorefrontDraftInput): Promise<StorefrontDraftResult> {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageStores(role)) return { ok: false, message: 'Only workspace owners and admins can edit storefronts.' };

  const storeId = input.storeId.trim();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(storeId)) return { ok: false, message: 'A valid store is required.' };
  const themeJson = typeof input.theme === 'string' ? input.theme : JSON.stringify(input.theme ?? null);
  const theme = parseStorefrontThemeJson(themeJson);
  const expectedState = parseExpectedStorefrontState(input.expectedState);
  if (!theme || !expectedState) return { ok: false, message: 'The draft or its revision token is invalid.' };

  const revisionName = input.revisionName?.trim() || null;
  const revisionId = revisionName ? (input.revisionId?.trim() || randomUUID()) : null;
  if (revisionName && (revisionName.length > 80 || revisionName.length < 1)) {
    return { ok: false, message: 'Revision names must be between 1 and 80 characters.' };
  }

  const { data: store, error: storeError } = await supabase
    .from('commerce_stores')
    .select('id,slug')
    .eq('id', storeId)
    .eq('workspace_id', workspace.id)
    .maybeSingle();
  if (storeError || !store) return { ok: false, message: 'The store was not found in this workspace.' };

  const commerceAdmin = createCommerceAdminClient();
  const { data: channel, error: channelError } = await commerceAdmin
    .from('commerce_sales_channels')
    .select('id,settings')
    .eq('workspace_id', workspace.id)
    .eq('kind', 'online_store')
    .maybeSingle();
  if (channelError || !channel) return { ok: false, message: 'The storefront settings could not be loaded.' };

  const now = new Date().toISOString();
  let settings = updateStorefrontThemeSettings(channel.settings, store.id, theme);
  if (revisionName && revisionId) {
    settings = createStorefrontThemeRevisionSettings(
      settings, store.id, theme, revisionId, now, revisionName
    );
  }

  const { data: nextState, error } = await supabase.rpc('save_commerce_storefront_theme_draft', {
    p_workspace_id: workspace.id,
    p_store_id: store.id,
    p_settings: settings,
    p_expected_state: expectedState,
    p_revision_id: revisionId,
    p_revision_name: revisionName
  });

  if (error) {
    if (error.code === '40001' || /changed in another editor/i.test(error.message)) {
      return { ok: false, conflict: true, message: 'This storefront changed in another editor. Reload to review the latest version before continuing.' };
    }
    if (error.code === '42501') return { ok: false, message: 'Only workspace owners and admins can edit storefronts.' };
    return { ok: false, message: 'The storefront draft could not be saved. Your last published design is unchanged.' };
  }

  // Draft-only writes must not revalidate the editor route while the merchant
  // is still typing. Revalidation can replace newer local input with this
  // earlier autosave snapshot. Named-revision creation refreshes deliberately
  // from the client after the snapshot has been saved.
  return {
    ok: true,
    expectedState: nextState ?? getStorefrontThemeConcurrencyState(settings, store.id),
    savedAt: now
  };
}

export async function autosaveStorefrontThemeDraftAction(input: StorefrontDraftInput): Promise<StorefrontDraftResult> {
  return persistStorefrontThemeDraft(input);
}

export async function saveNamedStorefrontThemeRevisionAction(input: StorefrontDraftInput): Promise<StorefrontDraftResult> {
  if (!input.revisionName?.trim()) {
    return { ok: false, message: 'Enter a name for this revision.' };
  }
  return persistStorefrontThemeDraft(input);
}

export async function saveStorefrontThemeAction(formData: FormData) {
  const storeId = field(formData, 'store_id');
  const theme = parseStorefrontThemeJson(field(formData, 'theme_json'));
  const expectedState = parseExpectedStorefrontState(field(formData, 'expected_state_json'));
  if (!theme || !expectedState) redirect('/store-builder?error=invalid');

  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageStores(role)) redirect('/store-builder?error=permission');
  const { data: store } = await supabase.from('commerce_stores')
    .select('id,slug').eq('id', storeId).eq('workspace_id', workspace.id).maybeSingle();
  if (!store) redirect('/store-builder?error=invalid');
  const commerceAdmin = createCommerceAdminClient();
  const { data: channel, error: channelError } = await commerceAdmin.from('commerce_sales_channels')
    .select('id,settings').eq('workspace_id', workspace.id).eq('kind', 'online_store').maybeSingle();
  if (channelError || !channel) redirect('/store-builder?error=save');

  const revisionId = randomUUID();
  const revisionName = 'Saved draft snapshot';
  const now = new Date().toISOString();
  const previous = getStorefrontDraftTheme(channel.settings, store.id);
  let settings = createStorefrontThemeRevisionSettings(channel.settings, store.id, previous, revisionId, now, revisionName);
  settings = updateStorefrontThemeSettings(settings, store.id, theme);
  const { error } = await supabase.rpc('save_commerce_storefront_theme_draft', {
    p_workspace_id: workspace.id,
    p_store_id: store.id,
    p_settings: settings,
    p_expected_state: expectedState,
    p_revision_id: revisionId,
    p_revision_name: revisionName
  });
  if (error) {
    if (error.code === '40001') redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=conflict');
    redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=save');
  }

  revalidatePath('/store-builder');
  revalidatePath('/s/' + workspace.slug + '/' + store.slug);
  redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&saved=1');
}

export async function publishStorefrontThemeAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageStores(role)) redirect('/store-builder?error=permission');

  const storeId = field(formData, 'store_id');
  const expectedState = parseExpectedStorefrontState(field(formData, 'expected_state_json'));
  if (!expectedState) redirect('/store-builder?store=' + encodeURIComponent(storeId) + '&error=conflict');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(storeId)) redirect('/store-builder?error=invalid');

  const { data: store, error: storeError } = await supabase.from('commerce_stores')
    .select('id,slug,status').eq('id', storeId).eq('workspace_id', workspace.id).maybeSingle();
  if (storeError || !store) redirect('/store-builder?error=invalid');
  if (store.status !== 'active') redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=store_draft');

  const commerceAdmin = createCommerceAdminClient();
  const { data: channel, error: channelError } = await commerceAdmin.from('commerce_sales_channels')
    .select('id,settings').eq('workspace_id', workspace.id).eq('kind', 'online_store').maybeSingle();
  if (channelError || !channel) redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=publish');
  const publicationRevisionId = randomUUID();
  const settings = publishStorefrontThemeSettings(channel.settings, store.id, publicationRevisionId, new Date().toISOString());
  if (!settings) redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=no_draft');

  const draftValue = isActionRecord(channel.settings) && isActionRecord(channel.settings.storefrontDrafts)
    ? channel.settings.storefrontDrafts[store.id] : null;
  const draftTheme = parseStorefrontThemeJson(JSON.stringify(draftValue));
  if (!draftTheme) redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=no_draft');
  const mediaVerification = await verifyStorefrontThemeMediaOwnership(commerceAdmin.storage, workspace.id, store.id, draftTheme);
  if (!mediaVerification.ok) {
    const error = mediaVerification.reason === 'unavailable'
      ? 'hero_image_check'
      : mediaVerification.reason === 'hero_missing' ? 'hero_image_required' : 'media_invalid';
    redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=' + error);
  }
  const changeSummary = draftTheme
    ? summarizeStorefrontThemeChanges(getStorefrontTheme(channel.settings, store.id), draftTheme)
    : [];
  const revisionName = field(formData, 'revision_name').slice(0, 80) || ('Published ' + new Date().toISOString().slice(0, 16).replace('T', ' '));

  const { error: publishError } = await supabase.rpc('publish_commerce_storefront_theme', {
    p_workspace_id: workspace.id,
    p_store_id: store.id,
    p_settings: settings,
    p_expected_state: expectedState,
    p_revision_id: publicationRevisionId,
    p_revision_name: revisionName,
    p_change_summary: changeSummary.length ? changeSummary : ['No material visual changes detected']
  });

  if (publishError) {
    if (publishError.code === '40001') redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=conflict');
    redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=publish');
  }
  revalidatePath('/store-builder');
  revalidatePath('/s/' + workspace.slug + '/' + store.slug);
  redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&published=1');
}

export async function restoreStorefrontThemeRevisionAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageStores(role)) redirect('/store-builder?error=permission');

  const storeId = field(formData, 'store_id');
  const revisionId = field(formData, 'revision_id');
  const expectedState = parseExpectedStorefrontState(field(formData, 'expected_state_json'));
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(storeId) || !uuid.test(revisionId) || !expectedState) redirect('/store-builder?error=invalid');

  const { data: store } = await supabase.from('commerce_stores')
    .select('id,slug').eq('id', storeId).eq('workspace_id', workspace.id).maybeSingle();
  if (!store) redirect('/store-builder?error=invalid');

  const commerceAdmin = createCommerceAdminClient();
  const { data: channel, error } = await commerceAdmin.from('commerce_sales_channels')
    .select('id,settings').eq('workspace_id', workspace.id).eq('kind', 'online_store').maybeSingle();
  if (error || !channel) redirect('/store-builder?error=save');

  const restored = restoreStorefrontThemeRevisionSettings(
    channel.settings, store.id, revisionId, randomUUID(), new Date().toISOString()
  );
  if (!restored) redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=revision');
  const restoredTheme = parseStorefrontThemeJson(JSON.stringify(
    isActionRecord(restored.storefrontDrafts) ? restored.storefrontDrafts[store.id] : null
  ));
  if (!restoredTheme) redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=revision');

  const newRevisionId = randomUUID();
  const now = new Date().toISOString();
  const settings = createStorefrontThemeRevisionSettings(restored, store.id, restoredTheme, newRevisionId, now, 'Restored draft');
  const mergedSettings = updateStorefrontThemeSettings(settings, store.id, restoredTheme);
  const { error: saveError } = await supabase.rpc('save_commerce_storefront_theme_draft', {
    p_workspace_id: workspace.id,
    p_store_id: store.id,
    p_settings: mergedSettings,
    p_expected_state: expectedState,
    p_revision_id: newRevisionId,
    p_revision_name: 'Restored draft'
  });
  if (saveError) {
    if (saveError.code === '40001') redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=conflict');
    redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=save');
  }

  revalidatePath('/store-builder');
  redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&restored=1');
}

export async function rollbackStorefrontPublicationAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageStores(role)) redirect('/store-builder?error=permission');
  const storeId = field(formData, 'store_id');
  const publicationId = field(formData, 'publication_id');
  const expectedState = parseExpectedStorefrontState(field(formData, 'expected_state_json'));
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(storeId) || !uuid.test(publicationId) || !expectedState) redirect('/store-builder?error=invalid');

  const { data: store } = await supabase.from('commerce_stores')
    .select('id,slug,status').eq('id', storeId).eq('workspace_id', workspace.id).maybeSingle();
  if (!store) redirect('/store-builder?error=invalid');
  if (store.status !== 'active') redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=store_draft');

  const commerceAdmin = createCommerceAdminClient();
  const { data: channel, error: channelError } = await commerceAdmin.from('commerce_sales_channels')
    .select('settings').eq('workspace_id', workspace.id).eq('kind', 'online_store').maybeSingle();
  if (channelError || !channel) redirect('/store-builder?error=save');

  const { data: source, error: sourceError } = await supabase.from('commerce_storefront_publications')
    .select('id,published_theme,revision_name')
    .eq('id', publicationId).eq('workspace_id', workspace.id).eq('store_id', store.id).maybeSingle();
  const sourceTheme = source ? parseStorefrontThemeJson(JSON.stringify(source.published_theme)) : null;
  if (sourceError || !source || !sourceTheme) redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=revision');

  const mediaVerification = await verifyStorefrontThemeMediaOwnership(commerceAdmin.storage, workspace.id, store.id, sourceTheme);
  if (!mediaVerification.ok) {
    const error = mediaVerification.reason === 'unavailable'
      ? 'hero_image_check'
      : mediaVerification.reason === 'hero_missing' ? 'hero_image_required' : 'media_invalid';
    redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=' + error);
  }

  const summary = summarizeStorefrontThemeChanges(getStorefrontTheme(channel.settings, store.id), sourceTheme);
  const { error } = await supabase.rpc('rollback_commerce_storefront_publication', {
    p_workspace_id: workspace.id,
    p_store_id: store.id,
    p_publication_id: source.id,
    p_expected_state: expectedState,
    p_revision_id: randomUUID(),
    p_change_summary: summary.length ? summary : ['No material visual changes detected']
  });
  if (error) {
    if (error.code === '40001') redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=conflict');
    redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&error=rollback');
  }
  revalidatePath('/store-builder');
  revalidatePath('/s/' + workspace.slug + '/' + store.slug);
  redirect('/store-builder?store=' + encodeURIComponent(store.slug) + '&rolled_back=1');
}

export async function createStoreAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin'].includes(role)) redirect('/stores?error=permission');
  const name = field(formData, 'name');
  const slug = field(formData, 'slug')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  if (name.length < 2 || !slug) redirect('/stores?error=invalid');

  const { error } = await supabase.from('commerce_stores').insert({
    workspace_id: workspace.id,
    name,
    slug,
    status: 'draft'
  });

  if (error) redirect('/stores?error=save');
  revalidatePath('/stores');
  redirect('/stores?created=1');
}


export async function saveStoreDeliveryRateAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/stores?error=delivery_permission');

  const storeId = field(formData, 'store_id');
  const state = field(formData, 'state').toUpperCase();
  const deliveryFeeMinor = parseMajorAmount(field(formData, 'delivery_fee'));
  const estimatedMin = Number.parseInt(field(formData, 'estimated_days_min') || '1', 10);
  const estimatedMax = Number.parseInt(field(formData, 'estimated_days_max') || '3', 10);
  const isActive = field(formData, 'is_active') !== 'false';
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuid.test(storeId) || state.length < 2 || state.length > 32
    || deliveryFeeMinor === null || deliveryFeeMinor < 0
    || !Number.isInteger(estimatedMin) || !Number.isInteger(estimatedMax)
    || estimatedMin < 0 || estimatedMax < estimatedMin || estimatedMax > 90) {
    redirect('/stores?error=delivery_invalid');
  }

  const { error } = await supabase.rpc('save_commerce_store_delivery_rate', {
    p_workspace_id: workspace.id,
    p_store_id: storeId,
    p_state: state,
    p_delivery_fee_minor: deliveryFeeMinor,
    p_estimated_days_min: estimatedMin,
    p_estimated_days_max: estimatedMax,
    p_is_active: isActive
  });

  if (error) redirect('/stores?error=delivery_save');
  revalidatePath('/stores');
  revalidatePath('/s/' + workspace.slug);
  redirect('/stores?delivery=saved');
}

export async function saveShippingOriginAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/stores?error=shipping_permission');

  const storeId = field(formData, 'store_id');
  const contactName = field(formData, 'contact_name');
  const phone = field(formData, 'phone');
  const email = field(formData, 'email').toLowerCase();
  const addressLine1 = field(formData, 'address_line1');
  const addressLine2 = field(formData, 'address_line2') || null;
  const city = field(formData, 'city');
  const region = field(formData, 'region').toUpperCase();
  const postalCode = field(formData, 'postal_code') || null;
  const categoryId = Number.parseInt(field(formData, 'package_category_id'), 10);
  const length = Number(field(formData, 'package_length_cm'));
  const width = Number(field(formData, 'package_width_cm'));
  const height = Number(field(formData, 'package_height_cm'));
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if ((storeId && !uuid.test(storeId))
    || contactName.length < 2 || contactName.length > 120
    || phone.length < 7 || phone.length > 40
    || email.length < 5 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || addressLine1.length < 5 || addressLine1.length > 180
    || (addressLine2 !== null && addressLine2.length > 120)
    || city.length < 2 || city.length > 80
    || region.length < 2 || region.length > 32
    || (postalCode !== null && postalCode.length > 16)
    || !Number.isSafeInteger(categoryId) || categoryId <= 0
    || !Number.isFinite(length) || length < 1 || length > 300
    || !Number.isFinite(width) || width < 1 || width > 300
    || !Number.isFinite(height) || height < 1 || height > 300) {
    redirect('/stores?error=shipping_invalid');
  }

  const { error } = await supabase.rpc('save_commerce_shipping_origin', {
    p_workspace_id: workspace.id,
    p_store_id: storeId || null,
    p_contact_name: contactName,
    p_phone: phone,
    p_email: email,
    p_address_line1: addressLine1,
    p_address_line2: addressLine2,
    p_city: city,
    p_region: region,
    p_postal_code: postalCode,
    p_package_category_id: categoryId,
    p_package_length_cm: length,
    p_package_width_cm: width,
    p_package_height_cm: height
  });

  if (error) redirect('/stores?error=shipping_save');
  revalidatePath('/stores');
  revalidatePath('/dropshipping');
  redirect('/stores?shipping=saved');
}

export async function updateStorePublicationAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  const storeId = field(formData, 'store_id');
  const publish = field(formData, 'publish') === 'true';

  if (!storeId || !['owner', 'admin'].includes(role)) {
    redirect('/stores?error=permission');
  }

  const { error } = await supabase.rpc('set_commerce_store_publication', {
    p_workspace_id: workspace.id,
    p_store_id: storeId,
    p_publish: publish
  });

  if (error) {
    console.error('[commerce-action] store publication RPC failed', {
      code: error.code,
      message: error.message
    });
    redirect('/stores?error=' + (publish ? 'publish' : 'unpublish'));
  }

  const { data: store } = await supabase
    .from('commerce_stores')
    .select('slug')
    .eq('id', storeId)
    .eq('workspace_id', workspace.id)
    .maybeSingle();

  revalidatePath('/stores');
  revalidatePath('/dashboard');
  if (store?.slug) {
    revalidatePath('/s/' + workspace.slug + '/' + store.slug);
  }
  redirect('/stores?published=' + (publish ? '1' : '0'));
}

export async function placeOrderAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canOperatePos(role)) redirect('/pos?error=permission');
  const variantId = field(formData, 'variant_id');
  const locationId = field(formData, 'location_id');
  const channelId = field(formData, 'channel_id');
  const customerId = field(formData, 'customer_id') || null;
  const quantity = Number.parseInt(field(formData, 'quantity'), 10);
  const provider = field(formData, 'payment_provider') || 'cash';

  if (!variantId || !locationId || !channelId || !Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
    redirect('/pos?error=invalid');
  }

  if (provider === 'paystack' || provider === 'flutterwave') {
    if (!getConfiguredPaymentProviderSecret(provider)) redirect('/pos?error=payment_not_configured');
    const { data: variant, error: variantError } = await supabase
      .from('commerce_product_variants')
      .select('currency')
      .eq('id', variantId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();
    if (variantError || variant?.currency !== 'NGN') redirect('/pos?error=currency');
  }

  const idempotencyKey = field(formData, 'idempotency_key');
  if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 128) redirect('/pos?error=invalid');
  const { data: orderId, error } = await supabase.rpc('place_commerce_order', {
    p_workspace_id: workspace.id,
    p_variant_id: variantId,
    p_location_id: locationId,
    p_channel_id: channelId,
    p_customer_id: customerId,
    p_quantity: quantity,
    p_idempotency_key: idempotencyKey,
    p_payment_provider: provider
  });

  if (error || !orderId) redirect('/pos?error=order');
  revalidatePath('/orders');
  revalidatePath('/inventory');
  revalidatePath('/dashboard');

  if (provider === 'paystack' || provider === 'flutterwave') {
    redirect(`/orders/${orderId}/checkout?provider=${provider}`);
  }

  redirect(`/pos/receipt/${orderId}`);
}

export async function updateOrderStatusAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageOrders(role)) redirect('/orders?error=permission');
  const orderId = field(formData, 'order_id');
  const status = field(formData, 'status');

  if (!orderId || !status) redirect('/orders?error=invalid');

  const { error } = await supabase.rpc('update_commerce_order_status', {
    p_workspace_id: workspace.id,
    p_order_id: orderId,
    p_new_status: status
  });

  if (error) redirect('/orders?error=status');
  revalidatePath('/orders');
  revalidatePath('/inventory');
  revalidatePath('/dashboard');
  redirect('/orders?updated=1');
}

export async function verifyShipmentHandoffOtpAction(formData: FormData) {
  const { workspace, role } = await getMerchantContext();
  if (!canManageOrders(role)) redirect('/orders?error=permission');

  const shipmentId = field(formData, 'shipment_id');
  const code = field(formData, 'handoff_code');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(shipmentId) || !/^[0-9]{6}$/.test(code)) redirect('/orders?error=handoff_invalid');

  const secret = process.env.COMMERCE_HANDOFF_OTP_SECRET;
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) redirect('/orders?error=handoff_unavailable');

  const codeHash = createShipmentHandoffCodeHash(shipmentId, code, secret);
  const admin = createCommerceAdminClient();
  const { data, error } = await admin.rpc('verify_commerce_shipment_handoff_otp', {
    p_workspace_id: workspace.id,
    p_shipment_id: shipmentId,
    p_code_hash: codeHash
  });
  const result = data as { status?: string } | null;
  if (error || result?.status !== 'verified') {
    const safeStatuses = new Set(['invalid','locked','expired','not_ready','not_found','not_issued','already_verified']);
    const status = result?.status && safeStatuses.has(result.status) ? result.status : 'failed';
    redirect('/orders?error=handoff_' + status);
  }

  revalidatePath('/orders');
  revalidatePath('/shipping');
  redirect('/orders?handoff=verified');
}

export async function initializePaymentAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManagePayments(role)) redirect('/orders?error=permission');
  const orderId = field(formData, 'order_id');
  const provider = field(formData, 'provider');

  if (!orderId || !['paystack', 'flutterwave'].includes(provider)) {
    redirect('/orders?error=payment');
  }

  const paymentProvider = provider === 'paystack' ? 'paystack' : 'flutterwave';
  const secret = getConfiguredPaymentProviderSecret(paymentProvider);

  // Check API and webhook verification configuration before touching a payment attempt.
  if (!secret) {
    redirect(`/orders/${orderId}/checkout?error=not_configured`);
  }

  const { data: order, error: orderError } = await supabase
    .from('commerce_orders')
    .select('id, customer_id, total_minor, currency, payment_status, status')
    .eq('id', orderId)
    .eq('workspace_id', workspace.id)
    .single();

  if (orderError || !order) redirect('/orders?error=order');
  if (order.currency !== 'NGN') redirect(`/orders/${orderId}/checkout?error=currency`);

  if (!order.customer_id) redirect(`/orders/${orderId}/checkout?error=customer_email`);
  const { data: orderCustomer, error: orderCustomerError } = await supabase
    .from('commerce_customers')
    .select('email')
    .eq('id', order.customer_id)
    .eq('workspace_id', workspace.id)
    .maybeSingle();
  const buyerEmail = typeof orderCustomer?.email === 'string' ? orderCustomer.email.trim().toLowerCase() : '';
  if (orderCustomerError || buyerEmail.length > 254
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail)) {
    redirect(`/orders/${orderId}/checkout?error=customer_email`);
  }
  if (order.payment_status === 'paid' || order.status === 'cancelled' || order.status === 'fulfilled') {
    redirect(`/orders/${orderId}/checkout?error=closed`);
  }

  const { data: pendingAttempts, error: pendingAttemptsError } = await supabase
    .from('commerce_payment_attempts')
    .select('id,provider,status,provider_reference,amount_minor,currency')
    .eq('workspace_id', workspace.id)
    .eq('order_id', orderId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(10);

  if (pendingAttemptsError) redirect(`/orders/${orderId}/checkout?error=pending`);

  // Never switch provider while any earlier payment attempt is pending:
  // the first gateway may still complete even when its browser flow was closed.
  if (pendingAttempts?.some((pending) => pending.provider !== provider)) {
    redirect(`/orders/${orderId}/checkout?error=pending`);
  }

  let attempt = pendingAttempts?.find((pending) => pending.provider === provider) ?? null;

  if (!attempt) {
    const { data: newAttemptId, error: retryError } = await supabase.rpc('create_commerce_payment_retry', {
      p_workspace_id: workspace.id,
      p_order_id: orderId,
      p_provider: provider
    });
    if (retryError || !newAttemptId) redirect(`/orders/${orderId}/checkout?error=retry`);

    const { data: newAttempt, error: newAttemptError } = await supabase
      .from('commerce_payment_attempts')
      .select('id, provider, amount_minor, currency, status, provider_reference')
      .eq('id', newAttemptId)
      .single();
    if (newAttemptError || !newAttempt) redirect(`/orders/${orderId}/checkout?error=retry`);
    attempt = newAttempt;
  }

  if (!attempt) redirect(`/orders/${orderId}/checkout?error=retry`);

  if (attempt.provider_reference) {
    redirect(`/orders/${orderId}/checkout?error=pending`);
  }

  const siteUrl = getCommerceSiteUrl();
  const reference = createCommerceProviderReference(attempt.id);

  // Attach the reference before calling the gateway so a fast webhook or network timeout
  // can still be reconciled against this attempt.
  const { error: attachError } = await supabase.rpc('attach_commerce_payment_reference', {
    p_workspace_id: workspace.id,
    p_order_id: orderId,
    p_provider: provider,
    p_reference: reference
  });

  if (attachError) redirect(`/orders/${orderId}/checkout?error=reference`);

  if (provider === 'paystack') {
    const response = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        email: buyerEmail,
        amount: Number(attempt.amount_minor),
        currency: attempt.currency,
        reference,
        callback_url: new URL('/payments/return', siteUrl).toString(),
        metadata: { workspace_id: workspace.id, order_id: orderId, payment_attempt_id: attempt.id }
      })
    });

    const result = await response.json();
    if (!response.ok || result.status !== true) {
      await supabase.rpc('fail_commerce_payment_initialization', {
        p_workspace_id: workspace.id,
        p_order_id: orderId,
        p_provider: provider
      });
      redirect(`/orders/${orderId}/checkout?error=provider`);
    }

    if (!result.data?.authorization_url || result.data?.reference !== reference) {
      // The provider acknowledged the request but did not return a usable checkout URL.
      // Keep the attempt pending to avoid creating a duplicate charge; it needs reconciliation.
      redirect(`/orders/${orderId}/checkout?error=pending`);
    }

    redirect(result.data.authorization_url);
  }

  const response = await fetch('https://api.flutterwave.com/v3/payments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      tx_ref: reference,
      amount: Number(attempt.amount_minor) / 100,
      currency: attempt.currency,
      redirect_url: new URL('/payments/return', siteUrl).toString(),
      customer: { email: buyerEmail },
      meta: { workspace_id: workspace.id, order_id: orderId, payment_attempt_id: attempt.id }
    })
  });

  const result = await response.json();
  if (!response.ok || result.status !== 'success') {
    await supabase.rpc('fail_commerce_payment_initialization', {
      p_workspace_id: workspace.id,
      p_order_id: orderId,
      p_provider: provider
    });
    redirect(`/orders/${orderId}/checkout?error=provider`);
  }

  if (!result.data?.link) {
    // Keep an accepted but incomplete response pending for reconciliation.
    redirect(`/orders/${orderId}/checkout?error=pending`);
  }

  redirect(result.data.link);
}


export async function captureWhatsAppOrderAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const fullName = field(formData, 'customer_name');
  const phoneInput = field(formData, 'customer_phone');
  const email = field(formData, 'customer_email').toLowerCase();
  const variantId = field(formData, 'variant_id');
  const locationId = field(formData, 'location_id');
  const quantity = Number.parseInt(field(formData, 'quantity'), 10);
  const idempotencyKey = field(formData, 'idempotency_key');
  const provider = field(formData, 'payment_provider') || 'cash';
  const phone = phoneInput.replace(/[\s().-]/g, '');

  if (fullName.length < 2 || fullName.length > 120
    || !/^\+[1-9]\d{7,14}$/.test(phone)
    || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    || !variantId || !locationId
    || !Number.isInteger(quantity) || quantity < 1 || quantity > 10000
    || !/^[a-zA-Z0-9_-]{8,128}$/.test(idempotencyKey)
    || !['bank_transfer', 'paystack', 'flutterwave'].includes(provider)) {
    redirect('/whatsapp?error=invalid');
  }

  if (provider === 'paystack' || provider === 'flutterwave') {
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      redirect('/whatsapp?error=customer_email');
    }
    if (!getConfiguredPaymentProviderSecret(provider)) redirect('/whatsapp?error=payment_not_configured');
    const { data: variant, error: variantError } = await supabase
      .from('commerce_product_variants')
      .select('currency')
      .eq('id', variantId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();
    if (variantError || variant?.currency !== 'NGN') redirect('/whatsapp?error=currency');
  }

  const { data: channel, error: channelError } = await supabase.from('commerce_sales_channels')
    .select('id')
    .eq('workspace_id', workspace.id)
    .eq('kind', 'whatsapp')
    .eq('status', 'active')
    .limit(1)
    .maybeSingle();
  if (channelError || !channel) {
    console.error('[commerce-action] WhatsApp channel lookup failed', {
      code: channelError?.code ?? 'CHANNEL_NOT_FOUND',
      message: channelError?.message ?? 'No active WhatsApp sales channel'
    });
    redirect('/whatsapp?error=channel');
  }

  // Unique workspace+phone matching makes concurrent staff submissions race-safe.
  const { data: customerId, error: customerError } = await supabase.rpc('get_or_create_commerce_customer', {
    p_workspace_id: workspace.id,
    p_full_name: fullName,
    p_email: email || null,
    p_phone: phone
  });
  if (customerError || !customerId) {
    console.error('[commerce-action] WhatsApp customer upsert failed', {
      code: customerError?.code ?? 'CUSTOMER_NOT_CREATED',
      message: customerError?.message ?? 'Customer RPC returned no identifier'
    });
    redirect('/whatsapp?error=customer');
  }

  const { data: orderId, error: orderError } = await supabase.rpc('place_commerce_order', {
    p_workspace_id: workspace.id,
    p_variant_id: variantId,
    p_location_id: locationId,
    p_channel_id: channel.id,
    p_customer_id: customerId,
    p_quantity: quantity,
    p_idempotency_key: idempotencyKey,
    p_payment_provider: provider
  });
  if (orderError || !orderId) {
    console.error('[commerce-action] WhatsApp order RPC failed', {
      code: orderError?.code ?? 'ORDER_NOT_CREATED',
      message: orderError?.message ?? 'Order RPC returned no identifier'
    });
    redirect('/whatsapp?error=order');
  }

  revalidatePath('/whatsapp');
  revalidatePath('/orders');
  revalidatePath('/customers');
  revalidatePath('/inventory');
  revalidatePath('/dashboard');
  if (provider === 'paystack' || provider === 'flutterwave') {
    redirect('/orders/' + orderId + '/checkout?provider=' + provider);
  }
  redirect('/whatsapp?created=1&order=' + encodeURIComponent(orderId) + '&phone=' + encodeURIComponent(phone));
}

export async function placeMultiLineOrderAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canOperatePos(role)) redirect('/pos?error=permission');
  const locationId = field(formData, 'location_id');
  const channelId = field(formData, 'channel_id');
  const customerId = field(formData, 'customer_id') || null;
  const provider = field(formData, 'payment_provider') || 'cash';
  if (role === 'cashier' && (provider !== 'cash' || customerId !== null)) {
    redirect('/pos?error=payment_permission');
  }
  const idempotencyKey = field(formData, 'idempotency_key');
  const cashTenderedMinor = provider === 'cash'
    ? parseMajorAmount(field(formData, 'cash_tendered'))
    : null;
  let items: Array<{ variant_id: string; quantity: number }>;

  try {
    const parsed: unknown = JSON.parse(field(formData, 'items_json'));
    if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 50) {
      redirect('/pos?error=invalid');
    }
    items = parsed.map((item: unknown) => {
      if (typeof item !== 'object' || item === null) throw new Error('Invalid cart line');
      const row = item as Record<string, unknown>;
      if (typeof row.variant_id !== 'string'
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.variant_id)
        || !Number.isInteger(row.quantity) || Number(row.quantity) < 1 || Number(row.quantity) > 10000) {
        throw new Error('Invalid cart line');
      }
      return { variant_id: row.variant_id, quantity: Number(row.quantity) };
    });
  } catch {
    redirect('/pos?error=invalid');
  }

  if (!locationId || !channelId || !/^[a-zA-Z0-9_-]{8,128}$/.test(idempotencyKey)
    || !['cash', 'bank_transfer', 'paystack', 'flutterwave'].includes(provider)) {
    redirect('/pos?error=invalid');
  }
  if (provider === 'cash' && (cashTenderedMinor === null || cashTenderedMinor < 0)) {
    redirect('/pos?error=tender');
  }

  if (provider === 'paystack' || provider === 'flutterwave') {
    if (!getConfiguredPaymentProviderSecret(provider)) redirect('/pos?error=payment_not_configured');
    const variantIds = [...new Set((items ?? []).map((item) => item.variant_id))];
    const { data: variants, error: variantsError } = await supabase
      .from('commerce_product_variants')
      .select('id,currency')
      .eq('workspace_id', workspace.id)
      .in('id', variantIds);
    if (variantsError || !variants || variants.length !== variantIds.length
      || variants.some((variant) => variant.currency !== 'NGN')) {
      redirect('/pos?error=currency');
    }
  }
  if (provider === 'paystack' || provider === 'flutterwave') {
    if (!customerId) redirect('/pos?error=customer_email');
    const { data: buyer, error: buyerError } = await supabase
      .from('commerce_customers')
      .select('email')
      .eq('id', customerId)
      .eq('workspace_id', workspace.id)
      .maybeSingle();
    const buyerEmail = typeof buyer?.email === 'string' ? buyer.email.trim() : '';
    if (buyerError || buyerEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail)) {
      redirect('/pos?error=customer_email');
    }
  }

  const orderResult = provider === 'cash'
    ? await supabase.rpc('place_commerce_multi_line_order_with_cash_tender', {
        p_workspace_id: workspace.id,
        p_items: items!,
        p_location_id: locationId,
        p_channel_id: channelId,
        p_customer_id: customerId,
        p_idempotency_key: idempotencyKey,
        p_cash_tendered_minor: cashTenderedMinor
      })
    : await supabase.rpc('place_commerce_multi_line_order', {
        p_workspace_id: workspace.id,
        p_items: items!,
        p_location_id: locationId,
        p_channel_id: channelId,
        p_customer_id: customerId,
        p_idempotency_key: idempotencyKey,
        p_payment_provider: provider
      });

  const { data: orderId, error } = orderResult;
  if (error || !orderId) {
    if (error?.message?.toLowerCase().includes('cash tender')) redirect('/pos?error=tender');
    redirect('/pos?error=order');
  }
  revalidatePath('/orders');
  revalidatePath('/inventory');
  revalidatePath('/dashboard');

  if (provider === 'paystack' || provider === 'flutterwave') {
    redirect(`/orders/${orderId}/checkout?provider=${provider}`);
  }
  redirect(`/pos/receipt/${orderId}`);
}

export async function updateProductAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/products?error=permission');
  const productId = field(formData, 'product_id');
  const variantId = field(formData, 'variant_id');
  const title = field(formData, 'title');
  const description = field(formData, 'description');
  const sku = field(formData, 'sku');
  const status = field(formData, 'status');
  const categoryId = field(formData, 'category_id');
  const hasStructuredCategory = formData.has('category_id');
  const priceMinor = parseMajorAmount(field(formData, 'price'));
  const costMinor = parseMajorAmount(field(formData, 'cost'));
  const shippingWeight = parseShippingWeight(field(formData, 'shipping_weight_kg'));
  const category = normalizeProductCategory(field(formData, 'category'));
  const tags = parseProductTags(field(formData, 'tags'));

  if (category === undefined || tags === undefined || (categoryId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(categoryId))) redirect('/products?error=taxonomy_invalid');
  if (!productId || !variantId || title.length < 1 || title.length > 200
    || description.length > 5000 || sku.length > 80
    || !['draft', 'active', 'archived'].includes(status) || priceMinor === null || costMinor === null || costMinor < 0 || shippingWeight === undefined) {
    redirect('/products?error=invalid');
  }

  const { error } = await supabase.rpc('update_commerce_product', {
    p_workspace_id: workspace.id,
    p_product_id: productId,
    p_variant_id: variantId,
    p_title: title,
    p_description: description || null,
    p_status: status,
    p_sku: sku || null,
    p_price_minor: priceMinor
  });

  if (error) redirect('/products?error=save');
  const { error: taxonomyError } = await supabase.from('commerce_products')
    .update({ category, tags })
    .eq('workspace_id', workspace.id)
    .eq('id', productId);
  if (taxonomyError) redirect('/products?error=taxonomy_save');
  if (hasStructuredCategory) {
    const { error: categoryAssignmentError } = await supabase.rpc('set_commerce_product_category', {
      p_workspace_id: workspace.id,
      p_product_id: productId,
      p_category_id: categoryId || null
    });
    if (categoryAssignmentError) redirect('/products?error=taxonomy_save');
  }
  const { error: weightError } = await supabase
    .from('commerce_product_variants')
    .update({ shipping_weight_kg: shippingWeight, cost_minor: costMinor })
    .eq('workspace_id', workspace.id)
    .eq('product_id', productId)
    .eq('id', variantId);
  if (weightError) redirect('/products?error=shipping_weight');
  revalidatePath('/products');
  revalidatePath('/inventory');
  revalidatePath('/dashboard');
  revalidatePath('/stores');
  redirect('/products?updated=1');
}

export async function createInventoryLocationAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  const name = field(formData, 'name');

  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/inventory?error=permission');
  if (name.length < 2 || name.length > 120) redirect('/inventory?error=location');

  const { error } = await supabase.from('commerce_inventory_locations').insert({
    workspace_id: workspace.id,
    name
  });

  if (error) redirect('/inventory?error=location');
  revalidatePath('/inventory');
  redirect('/inventory?location=created');
}


export async function saveDropshipProfileAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/dropshipping?error=permission');

  const publicName = field(formData, 'public_name');
  const state = field(formData, 'state').toUpperCase();
  const city = field(formData, 'city');
  const dispatchMin = Number.parseInt(field(formData, 'dispatch_days_min') || '1', 10);
  const dispatchMax = Number.parseInt(field(formData, 'dispatch_days_max') || '3', 10);
  const publicNotes = field(formData, 'public_notes');
  const enabled = field(formData, 'enabled') === 'on';

  if (publicName.length < 2 || publicName.length > 120
    || city.length < 2 || city.length > 80
    || !Number.isInteger(dispatchMin) || !Number.isInteger(dispatchMax)
    || dispatchMin < 0 || dispatchMax < dispatchMin
    || dispatchMax > 90 || publicNotes.length > 1000) {
    redirect('/dropshipping?error=profile_invalid');
  }

  const { error } = await supabase.rpc('save_commerce_dropship_profile', {
    p_workspace_id: workspace.id,
    p_public_name: publicName,
    p_state: state,
    p_city: city,
    p_dispatch_days_min: dispatchMin,
    p_dispatch_days_max: dispatchMax,
    p_public_notes: publicNotes || null,
    p_enabled: enabled
  });

  if (error) redirect('/dropshipping?error=profile');
  revalidatePath('/dropshipping');
  redirect('/dropshipping?profile=saved');
}

export async function publishDropshipListingAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/dropshipping?error=permission');

  const productVariant = field(formData, 'product_variant');
  const [productId, variantId] = productVariant.split('|');
  const locationId = field(formData, 'location_id');
  const wholesalePriceMinor = parseMajorAmount(field(formData, 'wholesale_price'));
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuid.test(productId ?? '') || !uuid.test(variantId ?? '') || !uuid.test(locationId)
    || wholesalePriceMinor === null || wholesalePriceMinor <= 0) {
    redirect('/dropshipping?error=listing_invalid');
  }

  const { error } = await supabase.rpc('publish_commerce_dropship_listing', {
    p_workspace_id: workspace.id,
    p_product_id: productId,
    p_variant_id: variantId,
    p_location_id: locationId,
    p_wholesale_price_minor: wholesalePriceMinor
  });

  if (error) redirect('/dropshipping?error=listing');
  revalidatePath('/dropshipping');
  redirect('/dropshipping?listing=published');
}

export async function setDropshipListingStatusAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/dropshipping?error=permission');

  const listingId = field(formData, 'listing_id');
  const status = field(formData, 'status');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(listingId)
    || !['active', 'paused'].includes(status)) {
    redirect('/dropshipping?error=listing_invalid');
  }

  const { error } = await supabase.rpc('set_commerce_dropship_listing_status', {
    p_workspace_id: workspace.id,
    p_listing_id: listingId,
    p_status: status
  });
  if (error) redirect('/dropshipping?error=listing');
  revalidatePath('/dropshipping');
  redirect('/dropshipping?listing=updated');
}

export async function importDropshipListingAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/dropshipping?error=permission');

  const listingId = field(formData, 'listing_id');
  const locationId = field(formData, 'location_id');
  const retailPriceMinor = parseMajorAmount(field(formData, 'retail_price'));
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuid.test(listingId) || !uuid.test(locationId)
    || retailPriceMinor === null || retailPriceMinor <= 0) {
    redirect('/dropshipping?error=import_invalid');
  }

  const { error } = await supabase.rpc('import_commerce_dropship_listing', {
    p_reseller_workspace_id: workspace.id,
    p_listing_id: listingId,
    p_reseller_location_id: locationId,
    p_retail_price_minor: retailPriceMinor
  });

  if (error?.code === '23505') redirect('/dropshipping?error=already_imported');
  if (error) redirect('/dropshipping?error=import');
  revalidatePath('/dropshipping');
  revalidatePath('/products');
  revalidatePath('/inventory');
  revalidatePath('/stores');
  revalidatePath('/dashboard');
  redirect('/dropshipping?imported=1');
}

export async function updateDropshipFulfilmentAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/dropshipping?error=permission');

  const fulfilmentId = field(formData, 'fulfilment_id');
  const status = field(formData, 'status');
  const supplierNote = field(formData, 'supplier_note');

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(fulfilmentId)
    || !['accepted', 'packed'].includes(status)
    || supplierNote.length > 1000) {
    redirect('/dropshipping?error=fulfilment_invalid');
  }

  const { error } = await supabase.rpc('update_commerce_dropship_fulfilment', {
    p_supplier_workspace_id: workspace.id,
    p_fulfilment_id: fulfilmentId,
    p_new_status: status,
    p_carrier: null,
    p_tracking_reference: null,
    p_supplier_note: supplierNote || null
  });
  if (error) redirect('/dropshipping?error=fulfilment');

  let fulfilment = 'updated';
  if (status === 'packed') {
    const { data, error: bookingError } = await supabase.rpc('request_commerce_dropship_shipment_booking', {
      p_supplier_workspace_id: workspace.id,
      p_fulfilment_id: fulfilmentId
    });
    if (bookingError) redirect('/dropshipping?error=fulfilment');
    fulfilment = data === true ? 'booking' : 'waiting';
  }

  revalidatePath('/dropshipping');
  revalidatePath('/orders');
  redirect('/dropshipping?fulfilment=' + fulfilment);
}


export async function confirmCommerceBankTransferAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManagePayments(role)) redirect('/orders?error=permission');

  const orderId = field(formData, 'order_id');
  const paymentAttemptId = field(formData, 'payment_attempt_id');
  const bankReference = field(formData, 'bank_reference');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuid.test(orderId) || !uuid.test(paymentAttemptId)
    || bankReference.length < 6 || bankReference.length > 180
    || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{5,179}$/.test(bankReference)) {
    redirect('/orders?error=bank_transfer_invalid');
  }

  const { data, error } = await supabase.rpc('confirm_commerce_bank_transfer_payment', {
    p_workspace_id: workspace.id,
    p_order_id: orderId,
    p_payment_attempt_id: paymentAttemptId,
    p_bank_reference: bankReference
  });
  if (error || data !== true) redirect('/orders?error=bank_transfer_unconfirmed');

  revalidatePath('/orders');
  revalidatePath('/inventory');
  revalidatePath('/dashboard');
  redirect('/orders?bank_transfer=confirmed');
}


export async function requestCommerceRefundAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManagePayments(role)) redirect('/orders?error=permission');

  const orderId = field(formData, 'order_id');
  const paymentAttemptId = field(formData, 'payment_attempt_id');
  const amountMinor = parseMajorAmount(field(formData, 'refund_amount'));
  const reason = field(formData, 'refund_reason');
  const idempotencyKey = field(formData, 'idempotency_key');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuid.test(orderId) || !uuid.test(paymentAttemptId) || !uuid.test(idempotencyKey)
    || amountMinor === null || amountMinor <= 0 || reason.length < 3 || reason.length > 500) {
    redirect('/orders?error=refund_invalid');
  }

  const { data: refundId, error: createError } = await supabase.rpc('create_commerce_refund_request', {
    p_workspace_id: workspace.id,
    p_order_id: orderId,
    p_payment_attempt_id: paymentAttemptId,
    p_amount_minor: amountMinor,
    p_reason: reason,
    p_idempotency_key: idempotencyKey
  });
  if (createError || !refundId) redirect('/orders?error=refund_create');

  let admin;
  try {
    admin = createCommerceAdminClient();
  } catch {
    redirect('/orders?error=refund_service');
  }

  const { data: refund, error: refundLookupError } = await admin
    .from('commerce_refund_requests')
    .select('id,provider,provider_refund_reference,original_provider_reference,amount_minor,currency,status')
    .eq('id', refundId)
    .eq('workspace_id', workspace.id)
    .single();
  if (refundLookupError || !refund) redirect('/orders?error=refund_service');

  // The same idempotency key may be submitted twice by the browser. Never
  // send a second provider request after the first attempt has left "requested".
  if (refund.status !== 'requested') {
    revalidatePath('/orders');
    redirect('/orders?refund=existing');
  }

  const secret = getConfiguredPaymentProviderSecret(refund.provider);
  if (!secret) {
    await admin.rpc('update_commerce_refund_submission', {
      p_refund_id: refund.id, p_status: 'failed'
    });
    redirect('/orders?error=refund_not_configured');
  }

  let transactionId: string | null = null;
  if (refund.provider === 'flutterwave') {
    const { data: event } = await admin.from('commerce_payment_webhook_events')
      .select('transaction_id')
      .eq('provider', 'flutterwave')
      .eq('reference', refund.original_provider_reference)
      .eq('processing_result', 'succeeded')
      .not('processed_at', 'is', null)
      .not('transaction_id', 'is', null)
      .order('received_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    transactionId = event?.transaction_id ? String(event.transaction_id) : null;
    if (!transactionId || !/^\\d{1,32}$/.test(transactionId)) {
      await admin.rpc('update_commerce_refund_submission', {
        p_refund_id: refund.id, p_status: 'needs_attention'
      });
      redirect('/orders?error=refund_transaction');
    }
  }

  let response: Response;
  try {
    if (refund.provider === 'paystack') {
      response = await fetch('https://api.paystack.co/refund', {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          transaction: refund.original_provider_reference,
          amount: refund.amount_minor,
          currency: refund.currency,
          customer_note: reason,
          merchant_note: `Commerce refund ${refund.id}`,
          reference: refund.provider_refund_reference
        })
      });
    } else {
      const amountMajor = Number(refund.amount_minor) / 100;
      response = await fetch(`https://api.flutterwave.com/v3/transactions/${transactionId}/refund`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ amount: amountMajor, comments: `Commerce refund ${refund.id}: ${reason}` })
      });
    }
  } catch {
    // A network timeout is ambiguous: the provider may have accepted it.
    // Reserve the amount and require reconciliation rather than resubmitting.
    await admin.rpc('update_commerce_refund_submission', {
      p_refund_id: refund.id, p_status: 'needs_reconciliation'
    });
    revalidatePath('/orders');
    redirect('/orders?refund=reconcile');
  }

  const payload = await response.json().catch(() => null) as {
    status?: string | boolean;
    data?: { id?: string | number; status?: string; reference?: string; flw_ref?: string };
  } | null;

  if (!response.ok || !payload || (refund.provider === 'paystack' ? payload.status !== true : payload.status !== 'success')) {
    const status = response.status >= 500 || response.status === 429 ? 'needs_reconciliation' : 'failed';
    await admin.rpc('update_commerce_refund_submission', {
      p_refund_id: refund.id, p_status: status
    });
    revalidatePath('/orders');
    redirect(status === 'failed' ? '/orders?error=refund_provider' : '/orders?refund=reconcile');
  }

  const providerRefundId = payload.data?.id === undefined ? null : String(payload.data.id);
  if (!providerRefundId) {
    await admin.rpc('update_commerce_refund_submission', {
      p_refund_id: refund.id, p_status: 'needs_reconciliation'
    });
    revalidatePath('/orders');
    redirect('/orders?refund=reconcile');
  }

  const providerStatus = String(payload.data?.status ?? '').toLowerCase();
  const finalStatus = providerStatus === 'processed' || providerStatus === 'completed' || providerStatus === 'successful'
    ? 'succeeded'
    : providerStatus === 'failed' ? 'failed'
      : providerStatus === 'needs-attention' || providerStatus === 'needs_attention' ? 'needs_attention'
        : 'processing';
  const { error: updateError } = await admin.rpc('update_commerce_refund_submission', {
    p_refund_id: refund.id,
    p_status: finalStatus,
    p_provider_refund_id: providerRefundId,
    p_provider_refund_reference: payload.data?.reference ?? payload.data?.flw_ref ?? null
  });
  if (updateError) {
    revalidatePath('/orders');
    redirect('/orders?refund=reconcile');
  }

  revalidatePath('/orders');
  redirect(finalStatus === 'succeeded' ? '/orders?refund=completed' : '/orders?refund=processing');
}

export async function requestCommerceReturnAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageOrders(role)) redirect('/orders?error=permission');
  const orderItemId = field(formData, 'order_item_id');
  const quantity = Number(field(formData, 'quantity'));
  const reason = field(formData, 'return_reason');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(orderItemId) || !Number.isInteger(quantity) || quantity < 1 || reason.length < 3 || reason.length > 500) {
    redirect('/orders?error=return_invalid');
  }
  const { error } = await supabase.rpc('create_commerce_return_request', {
    p_workspace_id: workspace.id,
    p_order_item_id: orderItemId,
    p_quantity: quantity,
    p_reason: reason
  });
  if (error) redirect('/orders?error=return_create');
  revalidatePath('/orders');
  redirect('/orders?return=requested');
}

export async function transitionCommerceReturnAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageOrders(role)) redirect('/orders?error=permission');
  const returnId = field(formData, 'return_id');
  const status = field(formData, 'status');
  const restock = field(formData, 'restock') === 'true';
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(returnId) || !['approved','rejected','received','cancelled'].includes(status)) {
    redirect('/orders?error=return_invalid');
  }
  const { error } = await supabase.rpc('transition_commerce_return_request', {
    p_workspace_id: workspace.id,
    p_return_id: returnId,
    p_new_status: status,
    p_restock: restock
  });
  if (error) redirect('/orders?error=return_transition');
  revalidatePath('/orders');
  revalidatePath('/inventory');
  redirect('/orders?return=updated');
}


export async function reconcileCommerceRefundAction(formData: FormData) {
  const { workspace, role } = await getMerchantContext();
  if (!canManagePayments(role)) redirect('/orders?error=permission');
  const refundId = field(formData, 'refund_id');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(refundId)) redirect('/orders?error=refund_invalid');

  let admin: ReturnType<typeof createCommerceAdminClient>;
  try { admin = createCommerceAdminClient(); }
  catch { redirect('/orders?error=refund_service'); }

  const { data: refund, error: lookupError } = await admin.from('commerce_refund_requests')
    .select('id,order_id,payment_attempt_id,provider,provider_refund_id,provider_refund_reference,original_provider_reference,amount_minor,currency,status,reason,created_at')
    .eq('id', refundId)
    .eq('workspace_id', workspace.id)
    .maybeSingle();

  if (lookupError || !refund) redirect('/orders?error=refund_service');
  if (!['processing','needs_attention','needs_reconciliation'].includes(refund.status)
    || (!refund.provider_refund_id && !refund.provider_refund_reference)) {
    redirect('/orders?error=refund_not_reconcilable');
  }

  const secret = getConfiguredPaymentProviderSecret(refund.provider);
  if (!secret) redirect('/orders?error=refund_not_configured');

  const { data: event } = await admin.from('commerce_payment_webhook_events')
    .select('transaction_id')
    .eq('provider', refund.provider)
    .eq('reference', refund.original_provider_reference)
    .eq('processing_result', 'succeeded')
    .not('processed_at', 'is', null)
    .not('transaction_id', 'is', null)
    .order('received_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const transactionId = event?.transaction_id ? String(event.transaction_id) : '';
  if (!transactionId) redirect('/orders?error=refund_transaction');

  let response: Response;
  try {
    if (refund.provider === 'paystack') {
      const url = refund.provider_refund_id
        ? 'https://api.paystack.co/refund/' + encodeURIComponent(refund.provider_refund_id)
        : 'https://api.paystack.co/refund?reference=' + encodeURIComponent(refund.provider_refund_reference ?? '');
      response = await fetch(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${secret}` },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(15000)
      });
    } else if (refund.provider === 'flutterwave') {
      if (refund.provider_refund_id) {
        response = await fetch('https://api.flutterwave.com/v3/refunds/' + encodeURIComponent(refund.provider_refund_id), {
          method: 'GET',
          headers: { Authorization: `Bearer ${secret}` },
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(15000)
        });
      } else {
        const url = new URL('https://api.flutterwave.com/v3/refunds');
        url.searchParams.set('from', new Date(refund.created_at).toISOString().slice(0, 10));
        url.searchParams.set('to', new Date().toISOString().slice(0, 10));
        url.searchParams.set('id', transactionId);
        response = await fetch(url, {
          method: 'GET',
          headers: { Authorization: `Bearer ${secret}` },
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(15000)
        });
      }
    } else {
      redirect('/orders?error=refund_provider');
    }
  } catch {
    redirect('/orders?refund=reconcile');
  }

  type RefundData = {
    id?: string | number;
    status?: string;
    amount?: number;
    amount_refunded?: number;
    currency?: string;
    transaction?: string | number | { id?: string | number };
    transaction_id?: string | number;
    reference?: string;
    flw_ref?: string;
    comment?: string;
  };
  const payload = await response.json().catch(() => null) as {
    status?: string | boolean;
    data?: RefundData | RefundData[];
  } | null;
  if (!response.ok || !payload || (refund.provider === 'paystack' ? payload.status !== true : payload.status !== 'success')) {
    redirect('/orders?refund=reconcile');
  }

  let providerData: RefundData | null = null;
  if (Array.isArray(payload.data)) {
    const candidates = payload.data.filter(item => {
      if (refund.provider === 'paystack') {
        const observedTxn = typeof item.transaction === 'object' && item.transaction !== null
          ? String(item.transaction.id ?? '')
          : String(item.transaction ?? '');
        return String(item.reference ?? '') === refund.provider_refund_reference
          && observedTxn === transactionId;
      }
      return String(item.transaction_id ?? '') === transactionId
        && Math.round(Number(item.amount_refunded) * 100) === Number(refund.amount_minor)
        && String(item.comment ?? '').includes('Commerce refund ' + refund.id + ':');
    });
    if (candidates.length !== 1) redirect('/orders?refund=reconcile');
    providerData = candidates[0];
  } else {
    providerData = payload.data ?? null;
  }

  if (!providerData || providerData.id === undefined) redirect('/orders?refund=reconcile');
  const observedId = String(providerData.id);
  if (refund.provider_refund_id && observedId !== refund.provider_refund_id) {
    redirect('/orders?error=refund_identity');
  }

  const observedCurrency = String(providerData.currency ?? '').toUpperCase();
  if (observedCurrency && observedCurrency !== refund.currency.toUpperCase()) {
    await admin.rpc('update_commerce_refund_submission', { p_refund_id: refund.id, p_status: 'needs_attention' });
    redirect('/orders?error=refund_currency');
  }

  if (refund.provider === 'paystack') {
    const observedAmount = Number(providerData.amount);
    const observedTxn = typeof providerData.transaction === 'object' && providerData.transaction !== null
      ? String(providerData.transaction.id ?? '')
      : String(providerData.transaction ?? '');
    if (!Number.isSafeInteger(observedAmount) || observedAmount !== Number(refund.amount_minor)
      || observedTxn !== transactionId
      || String(providerData.reference ?? '') !== refund.provider_refund_reference) {
      await admin.rpc('update_commerce_refund_submission', { p_refund_id: refund.id, p_status: 'needs_attention' });
      redirect('/orders?error=refund_amount');
    }
  } else {
    const observedAmount = Number(providerData.amount_refunded);
    if (!Number.isFinite(observedAmount) || Math.round(observedAmount * 100) !== Number(refund.amount_minor)
      || String(providerData.transaction_id ?? '') !== transactionId
      || !String(providerData.comment ?? '').includes('Commerce refund ' + refund.id + ':')) {
      await admin.rpc('update_commerce_refund_submission', { p_refund_id: refund.id, p_status: 'needs_attention' });
      redirect('/orders?error=refund_identity');
    }
  }

  const providerStatus = String(providerData.status ?? '').toLowerCase().replaceAll('-', '_');
  const finalStatus = ['processed','completed','successful','completed_mpgs','completed_yesbank'].includes(providerStatus)
    ? 'succeeded'
    : providerStatus === 'failed' ? 'failed'
      : providerStatus === 'needs_attention' ? 'needs_attention'
        : 'processing';

  const { error: updateError } = await admin.rpc('update_commerce_refund_submission', {
    p_refund_id: refund.id,
    p_status: finalStatus,
    p_provider_refund_id: observedId,
    p_provider_refund_reference: providerData.flw_ref ?? providerData.reference ?? refund.provider_refund_reference
  });
  if (updateError) redirect('/orders?error=refund_service');
  revalidatePath('/orders');
  redirect(finalStatus === 'succeeded' ? '/orders?refund=completed' : finalStatus === 'failed' ? '/orders?refund=failed' : '/orders?refund=processing');
}


function taxonomyUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export async function createProductCategoryAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageCatalogue(role)) redirect('/catalogue/taxonomy?error=permission');
  const name = field(formData, 'name');
  const requestedSlug = field(formData, 'slug');
  const slug = requestedSlug ? makeCatalogueSlug(requestedSlug) : makeCatalogueSlug(name);
  const parentId = field(formData, 'parent_id');
  const description = field(formData, 'description');
  const sortOrder = Number(field(formData, 'sort_order') || '0');
  if (name.length < 1 || name.length > 80 || !slug || (parentId && !taxonomyUuid(parentId))
    || description.length > 500 || !Number.isInteger(sortOrder) || sortOrder < -100000 || sortOrder > 100000) {
    redirect('/catalogue/taxonomy?error=category_invalid');
  }
  const { error } = await supabase.rpc('create_commerce_product_category', {
    p_workspace_id: workspace.id,
    p_name: name,
    p_slug: slug,
    p_parent_id: parentId || null,
    p_description: description || null,
    p_sort_order: sortOrder
  });
  if (error) redirect('/catalogue/taxonomy?error=category_save');
  revalidatePath('/catalogue/taxonomy');
  revalidatePath('/products');
  redirect('/catalogue/taxonomy?category=created');
}

export async function updateProductCategoryAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageCatalogue(role)) redirect('/catalogue/taxonomy?error=permission');
  const categoryId = field(formData, 'category_id');
  const name = field(formData, 'name');
  const requestedSlug = field(formData, 'slug');
  const slug = requestedSlug ? makeCatalogueSlug(requestedSlug) : makeCatalogueSlug(name);
  const parentId = field(formData, 'parent_id');
  const description = field(formData, 'description');
  const sortOrder = Number(field(formData, 'sort_order') || '0');
  const isActive = field(formData, 'is_active') === 'on';
  if (!taxonomyUuid(categoryId) || name.length < 1 || name.length > 80 || !slug
    || (parentId && !taxonomyUuid(parentId)) || description.length > 500
    || !Number.isInteger(sortOrder) || sortOrder < -100000 || sortOrder > 100000) {
    redirect('/catalogue/taxonomy?error=category_invalid');
  }
  const { error } = await supabase.rpc('update_commerce_product_category', {
    p_workspace_id: workspace.id, p_category_id: categoryId, p_name: name, p_slug: slug,
    p_parent_id: parentId || null, p_description: description || null,
    p_sort_order: sortOrder, p_is_active: isActive
  });
  if (error) redirect('/catalogue/taxonomy?error=category_save');
  revalidatePath('/catalogue/taxonomy');
  revalidatePath('/products');
  revalidatePath('/stores');
  redirect('/catalogue/taxonomy?category=updated');
}

export async function createProductCollectionAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageCatalogue(role)) redirect('/catalogue/taxonomy?error=permission');
  const name = field(formData, 'name');
  const requestedSlug = field(formData, 'slug');
  const slug = requestedSlug ? makeCatalogueSlug(requestedSlug) : makeCatalogueSlug(name);
  const description = field(formData, 'description');
  const sortOrder = Number(field(formData, 'sort_order') || '0');
  if (name.length < 2 || name.length > 100 || !slug || description.length > 1000
    || !Number.isInteger(sortOrder) || sortOrder < -100000 || sortOrder > 100000) {
    redirect('/catalogue/taxonomy?error=collection_invalid');
  }
  const { error } = await supabase.rpc('create_commerce_product_collection', {
    p_workspace_id: workspace.id, p_name: name, p_slug: slug,
    p_description: description || null, p_is_published: field(formData, 'is_published') === 'on',
    p_sort_order: sortOrder
  });
  if (error) redirect('/catalogue/taxonomy?error=collection_save');
  revalidatePath('/catalogue/taxonomy');
  revalidatePath('/stores');
  redirect('/catalogue/taxonomy?collection=created');
}

export async function updateProductCollectionAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageCatalogue(role)) redirect('/catalogue/taxonomy?error=permission');
  const collectionId = field(formData, 'collection_id');
  const name = field(formData, 'name');
  const requestedSlug = field(formData, 'slug');
  const slug = requestedSlug ? makeCatalogueSlug(requestedSlug) : makeCatalogueSlug(name);
  const description = field(formData, 'description');
  const sortOrder = Number(field(formData, 'sort_order') || '0');
  if (!taxonomyUuid(collectionId) || name.length < 2 || name.length > 100 || !slug
    || description.length > 1000 || !Number.isInteger(sortOrder) || sortOrder < -100000 || sortOrder > 100000) {
    redirect('/catalogue/taxonomy?error=collection_invalid');
  }
  const { error } = await supabase.rpc('update_commerce_product_collection', {
    p_workspace_id: workspace.id, p_collection_id: collectionId, p_name: name, p_slug: slug,
    p_description: description || null, p_is_published: field(formData, 'is_published') === 'on',
    p_sort_order: sortOrder
  });
  if (error) redirect('/catalogue/taxonomy?error=collection_save');
  revalidatePath('/catalogue/taxonomy');
  revalidatePath('/stores');
  redirect('/catalogue/taxonomy?collection=updated');
}

export async function setProductCollectionMembershipAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!canManageCatalogue(role)) redirect('/catalogue/taxonomy?error=permission');
  const collectionId = field(formData, 'collection_id');
  const productId = field(formData, 'product_id');
  const isMember = field(formData, 'is_member') === 'true';
  const sortOrder = Number(field(formData, 'sort_order') || '0');
  if (!taxonomyUuid(collectionId) || !taxonomyUuid(productId)
    || !Number.isInteger(sortOrder) || sortOrder < -100000 || sortOrder > 100000) {
    redirect('/catalogue/taxonomy?error=membership_invalid');
  }
  const { error } = await supabase.rpc('set_commerce_product_collection_membership', {
    p_workspace_id: workspace.id, p_collection_id: collectionId, p_product_id: productId,
    p_is_member: isMember, p_sort_order: sortOrder
  });
  if (error) redirect('/catalogue/taxonomy?error=membership_save');
  revalidatePath('/catalogue/taxonomy');
  revalidatePath('/stores');
  redirect('/catalogue/taxonomy?membership=updated');
}


export async function createInventoryTransferAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner','admin','manager','warehouse_operator'].includes(role)) redirect('/inventory?error=permission');
  const sourceLocationId = field(formData,'source_location_id');
  const destinationLocationId = field(formData,'destination_location_id');
  const variantIds = formData.getAll('variant_id').map((value) => String(value).trim());
  const quantities = formData.getAll('quantity').map((value) => String(value).trim());
  const notes = field(formData,'notes');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(sourceLocationId) || !uuid.test(destinationLocationId)
    || sourceLocationId === destinationLocationId || variantIds.length < 1
    || variantIds.length > 100 || variantIds.length !== quantities.length || notes.length > 500) {
    redirect('/inventory?error=transfer_invalid');
  }
  const items: Array<{ variant_id: string; quantity: number }> = [];
  for (let index = 0; index < variantIds.length; index += 1) {
    const variantId = variantIds[index];
    if (!variantId) continue;
    const quantity = Number(quantities[index]);
    if (!uuid.test(variantId) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000000000) {
      redirect('/inventory?error=transfer_invalid');
    }
    items.push({ variant_id: variantId, quantity });
  }
  if (!items.length || new Set(items.map((item) => item.variant_id)).size !== items.length) {
    redirect('/inventory?error=transfer_invalid');
  }
  const { error } = await supabase.rpc('create_commerce_inventory_transfer',{
    p_workspace_id:workspace.id,
    p_source_location_id:sourceLocationId,
    p_destination_location_id:destinationLocationId,
    p_items:items,
    p_notes:notes || null
  });
  if (error) redirect('/inventory?error=transfer');
  revalidatePath('/inventory');
  redirect('/inventory?transfer=created');
}

export async function dispatchInventoryTransferAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner','admin','manager','warehouse_operator'].includes(role)) redirect('/inventory?error=permission');
  const transferId = field(formData,'transfer_id');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(transferId)) {
    redirect('/inventory?error=transfer_invalid');
  }
  const { error } = await supabase.rpc('dispatch_commerce_inventory_transfer',{
    p_workspace_id:workspace.id,p_transfer_id:transferId
  });
  if (error) redirect('/inventory?error=transfer_dispatch');
  revalidatePath('/inventory');
  redirect('/inventory?transfer=dispatched');
}

export async function receiveInventoryTransferAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner','admin','manager','warehouse_operator'].includes(role)) redirect('/inventory?error=permission');
  const transferId = field(formData,'transfer_id');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(transferId)) {
    redirect('/inventory?error=transfer_invalid');
  }
  const { error } = await supabase.rpc('receive_commerce_inventory_transfer',{
    p_workspace_id:workspace.id,p_transfer_id:transferId
  });
  if (error) redirect('/inventory?error=transfer_receive');
  revalidatePath('/inventory');
  revalidatePath('/dashboard');
  redirect('/inventory?transfer=received');
}

export async function recordInventoryCountAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner','admin','manager','warehouse_operator','inventory_clerk'].includes(role)) redirect('/inventory?error=permission');
  const locationId = field(formData,'location_id');
  const variantIds = formData.getAll('variant_id').map((value) => String(value).trim());
  const counts = formData.getAll('counted_on_hand').map((value) => String(value).trim());
  const notes = field(formData,'notes');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(locationId) || variantIds.length < 1 || variantIds.length > 100
    || variantIds.length !== counts.length || notes.length > 500) redirect('/inventory?error=count_invalid');
  const lines: Array<{ variant_id: string; counted_on_hand: number }> = [];
  for (let index = 0; index < variantIds.length; index += 1) {
    const variantId = variantIds[index];
    if (!variantId) continue;
    const countedOnHand = Number(counts[index]);
    if (!uuid.test(variantId) || !Number.isSafeInteger(countedOnHand)
      || countedOnHand < 0 || countedOnHand > 2147483647) redirect('/inventory?error=count_invalid');
    lines.push({ variant_id: variantId, counted_on_hand: countedOnHand });
  }
  if (!lines.length || new Set(lines.map((line) => line.variant_id)).size !== lines.length) {
    redirect('/inventory?error=count_invalid');
  }
  const { error } = await supabase.rpc('record_commerce_inventory_count_batch',{
    p_workspace_id:workspace.id, p_location_id:locationId, p_lines:lines, p_notes:notes || null
  });
  if (error) redirect('/inventory?error=count');
  revalidatePath('/inventory');
  revalidatePath('/dashboard');
  revalidatePath('/reports');
  revalidatePath('/finance');
  redirect('/inventory?count=reconciled');
}

export async function saveInventoryReorderRuleAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner','admin','manager'].includes(role)) redirect('/inventory?error=permission');
  const locationId = field(formData,'location_id');
  const variantId = field(formData,'variant_id');
  const reorderPoint = Number(field(formData,'reorder_point'));
  const targetQuantity = Number(field(formData,'target_quantity'));
  const leadTimeDays = Number(field(formData,'lead_time_days') || '3');
  const preferredSupplierName = field(formData,'preferred_supplier_name');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(locationId) || !uuid.test(variantId)
    || !Number.isInteger(reorderPoint) || reorderPoint < 0
    || !Number.isInteger(targetQuantity) || targetQuantity <= reorderPoint
    || !Number.isInteger(leadTimeDays) || leadTimeDays < 0 || leadTimeDays > 365
    || preferredSupplierName.length > 160) {
    redirect('/inventory?error=reorder_invalid');
  }
  const { error } = await supabase.rpc('upsert_commerce_inventory_reorder_rule',{
    p_workspace_id:workspace.id,
    p_location_id:locationId,
    p_variant_id:variantId,
    p_reorder_point:reorderPoint,
    p_target_quantity:targetQuantity,
    p_lead_time_days:leadTimeDays,
    p_preferred_supplier_name:preferredSupplierName || null,
    p_is_active:true
  });
  if (error) redirect('/inventory?error=reorder');
  revalidatePath('/inventory');
  redirect('/inventory?reorder=saved');
}
