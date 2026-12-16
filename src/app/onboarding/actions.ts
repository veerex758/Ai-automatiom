'use server';

import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export async function createWorkspaceAction(formData: FormData) {
  const name = String(formData.get('business_name') ?? '').trim();
  const currency = String(formData.get('currency') ?? 'NGN').trim().toUpperCase();
  const slug = String(formData.get('slug') ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  if (name.length < 2 || name.length > 120 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || !/^[A-Z]{3}$/.test(currency)) {
    redirect('/onboarding?error=invalid');
  }

  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { error } = await supabase.rpc('create_commerce_workspace', {
    p_name: name,
    p_slug: slug,
    p_currency: currency
  });

  if (error) {
    redirect('/onboarding?error=create');
  }

  redirect('/dashboard');
}
