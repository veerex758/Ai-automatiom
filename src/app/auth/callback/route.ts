import { NextResponse, type NextRequest } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getCommerceSiteUrl } from '@/lib/site-url';
import { safeInternalPath } from '@/lib/redirects';

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  const siteUrl = getCommerceSiteUrl(process.env, request.nextUrl.origin);
  const nextPath = safeInternalPath(request.nextUrl.searchParams.get('next'), '/onboarding');

  if (code) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      return NextResponse.redirect(new URL(nextPath, siteUrl));
    }
  }

  const loginUrl = new URL('/login?error=confirmation', siteUrl);
  if (nextPath !== '/onboarding') loginUrl.searchParams.set('next', nextPath);
  return NextResponse.redirect(loginUrl);
}
