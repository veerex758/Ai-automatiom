'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';

function field(formData: FormData, name: string) {
  return String(formData.get(name) ?? '').trim();
}

const STORE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export async function createStoreAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin'].includes(role)) redirect('/stores?error=permission');

  const name = field(formData, 'name');
  const slug = field(formData, 'slug')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  if (name.length < 2 || name.length > 120 || !slug || slug.length > 80 || !STORE_SLUG_PATTERN.test(slug)) {
    redirect('/stores?error=invalid');
  }

  // Give the merchant an immediate, specific duplicate-slug response. The
  // unique database constraint below remains authoritative for concurrent submits.
  const { data: matchingStore, error: slugLookupError } = await supabase
    .from('commerce_stores')
    .select('id')
    .eq('workspace_id', workspace.id)
    .eq('slug', slug)
    .maybeSingle();
  if (slugLookupError) {
    console.error('[commerce:create-store] slug preflight failed', {
      code: slugLookupError.code ?? 'unknown'
    });
    redirect('/stores?error=save');
  }
  if (matchingStore) redirect('/stores?error=duplicate');

  const { error } = await supabase.from('commerce_stores').insert({
    workspace_id: workspace.id,
    name,
    slug,
    status: 'draft'
  });

  if (error) {
    // Record only the SQLSTATE and constraint identifier. Never log store names,
    // slugs, user data or raw database details.
    const constraint = error.message.match(/constraint "([^"]+)"/i)?.[1] ?? null;
    console.error('[commerce:create-store] database insert rejected', {
      code: error.code ?? 'unknown',
      constraint
    });
    // Database constraints remain authoritative. Translate known failures into
    // actionable merchant messages without exposing raw Postgres details.
    if (error.code === '23505') redirect('/stores?error=duplicate');
    if (error.code === '23514' && /store.{0,40}(limit|allowance|entitlement)|(?:limit|allowance|entitlement).{0,40}store/i.test(error.message)) {
      redirect('/stores?error=store_limit');
    }
    if (error.code === '42501') {
      if (/subscription.{0,40}(restricted|reactivate)|reactivate billing/i.test(error.message)) {
        redirect('/stores?error=subscription_restricted');
      }
      redirect('/stores?error=permission');
    }
    redirect('/stores?error=save');
  }
  revalidatePath('/stores');
  redirect('/store-builder?store=' + encodeURIComponent(slug) + '&created=1');
}

export async function updateStoreIdentityAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  if (!['owner', 'admin'].includes(role)) redirect('/stores?error=permission');

  const storeId = field(formData, 'store_id');
  const name = field(formData, 'name');
  const slug = field(formData, 'slug')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuid.test(storeId) || name.length < 2 || name.length > 120
    || !slug || slug.length > 80 || !STORE_SLUG_PATTERN.test(slug)) {
    redirect('/stores?error=identity_invalid');
  }

  const { data: currentStore, error: lookupError } = await supabase
    .from('commerce_stores')
    .select('id,slug')
    .eq('id', storeId)
    .eq('workspace_id', workspace.id)
    .maybeSingle();

  if (lookupError || !currentStore) redirect('/stores?error=identity_save');

  const { error } = await supabase
    .from('commerce_stores')
    .update({ name, slug })
    .eq('id', storeId)
    .eq('workspace_id', workspace.id);

  if (error) {
    redirect('/stores?error=' + (error.code === '23505' ? 'identity_conflict' : 'identity_save'));
  }

  revalidatePath('/stores');
  revalidatePath('/store-builder');
  revalidatePath('/s/' + workspace.slug + '/' + currentStore.slug);
  revalidatePath('/s/' + workspace.slug + '/' + slug);
  redirect('/stores?updated=1');
}
