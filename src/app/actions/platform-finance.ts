'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { isPlatformOperator } from '@/lib/platform-operations-access';
import { createCommerceAdminClient } from '@/lib/supabase/admin';

function field(formData: FormData, key: string) {
  return String(formData.get(key) ?? '').trim();
}

function positiveMinor(raw: string) {
  if (!/^\d{1,12}$/.test(raw)) return null;
  const amount = Number(raw);
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

const categories = new Set([
  'provider_fees','ai_inference','logistics','infrastructure','marketing',
  'engineering','customer_support','security_compliance','administration'
]);

export async function recordPlatformExpenseAction(formData: FormData) {
  const { user } = await getMerchantContext();
  if (!isPlatformOperator(user.id)) redirect('/operations/financials?error=permission');

  const category = field(formData, 'category');
  const description = field(formData, 'description');
  const amount = positiveMinor(field(formData, 'amount_minor'));
  const currency = field(formData, 'currency').toUpperCase();
  const date = field(formData, 'expense_date');
  const vendor = field(formData, 'vendor');
  const reference = field(formData, 'external_reference');
  const idempotencyKey = field(formData, 'idempotency_key');

  if (!categories.has(category) || description.length < 2 || description.length > 240
    || amount === null || !/^[A-Z]{3}$/.test(currency)
    || !/^platform-expense:[0-9a-f]{32}$/.test(idempotencyKey)
    || (date && !/^\d{4}-\d{2}-\d{2}$/.test(date))
    || vendor.length > 160 || reference.length > 180) {
    redirect('/operations/financials?error=invalid');
  }

  let result: { error: { message: string } | null };
  try {
    const admin = createCommerceAdminClient();
    result = await admin.rpc('record_commerce_platform_expense', {
      p_idempotency_key: idempotencyKey,
      p_expense_date: date || null,
      p_category: category,
      p_vendor: vendor || null,
      p_description: description,
      p_amount_minor: amount,
      p_currency: currency,
      p_external_reference: reference || null
    });
  } catch {
    redirect('/operations/financials?error=service_unavailable');
  }
  if (result.error) redirect('/operations/financials?error=save');

  revalidatePath('/operations/financials');
  redirect('/operations/financials?expense=recorded');
}
