'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ACTIVE_WORKSPACE_COOKIE } from '@/lib/merchant-workspace';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getCommerceSiteUrl } from '@/lib/site-url';
import { safeInternalPath } from '@/lib/redirects';

function value(formData: FormData, key: string) {
  return String(formData.get(key) ?? '').trim();
}

function withNext(path: string, nextPath: string) {
  return nextPath ? path + (path.includes('?') ? '&' : '?') + 'next=' + encodeURIComponent(nextPath) : path;
}

export async function signUpAction(formData: FormData) {
  const email = value(formData, 'email').toLowerCase();
  const password = String(formData.get('password') ?? '');
  const fullName = value(formData, 'full_name');
  const nextPath = safeInternalPath(value(formData, 'next'), '');

  if (!email.includes('@') || password.length < 10 || fullName.length < 2) {
    redirect(withNext('/signup?error=invalid', nextPath));
  }

  const supabase = await createSupabaseServerClient();
  const siteUrl = getCommerceSiteUrl();
  const callbackUrl = new URL('/auth/callback', siteUrl);
  if (nextPath) callbackUrl.searchParams.set('next', nextPath);

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: callbackUrl.toString(),
      data: { full_name: fullName }
    }
  });

  if (error) {
    redirect(withNext('/signup?error=failed', nextPath));
  }

  if (data.session) {
    redirect(nextPath || '/onboarding');
  }

  redirect(withNext('/login?check_email=1', nextPath));
}

export async function signInAction(formData: FormData) {
  const email = value(formData, 'email').toLowerCase();
  const password = String(formData.get('password') ?? '');
  const nextPath = safeInternalPath(value(formData, 'next'), '');

  if (!email.includes('@') || !password) {
    redirect(withNext('/login?error=invalid', nextPath));
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    redirect(withNext('/login?error=failed', nextPath));
  }

  redirect(nextPath || '/dashboard');
}

export async function signOutAction() {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  const cookieStore = await cookies();
  cookieStore.delete(ACTIVE_WORKSPACE_COOKIE);
  redirect('/login');
}
