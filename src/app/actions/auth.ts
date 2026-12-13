'use server';

import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getCommerceSiteUrl } from '@/lib/site-url';
import { safeInternalPath } from '@/lib/redirects';

function value(formData: FormData, key: string) {
  return String(formData.get(key) ?? '').trim();
}

export async function signUpAction(formData: FormData) {
  const email = value(formData, 'email').toLowerCase();
  const password = String(formData.get('password') ?? '');
  const fullName = value(formData, 'full_name');
  const nextPath = safeInternalPath(value(formData, 'next'), '');

  if (!email.includes('@') || password.length < 10 || fullName.length < 2) {
    redirect('/signup?error=invalid');
  }

  const supabase = await createSupabaseServerClient();
  const siteUrl = getCommerceSiteUrl();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: (() => {\n        const callbackUrl = new URL('/auth/callback', siteUrl);\n        if (nextPath) callbackUrl.searchParams.set('next', nextPath);\n        return callbackUrl.toString();\n      })(),
      data: { full_name: fullName }
    }
  });

  if (error) {
    redirect('/signup?error=failed');
  }

  if (data.session) {
    redirect('/onboarding');
  }

  redirect('/login?check_email=1');
}

export async function signInAction(formData: FormData) {
  const email = value(formData, 'email').toLowerCase();
  const password = String(formData.get('password') ?? '');

  if (!email.includes('@') || !password) {
    redirect('/login?error=invalid');
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    redirect('/login?error=failed');
  }

  redirect('/dashboard');
}

export async function signOutAction() {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  redirect('/login');
}
