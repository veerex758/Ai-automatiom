import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

export async function updateSupabaseSession(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY;

  // Public landing and auth screens remain testable before project credentials are configured.
  if (!url || !publishableKey) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, cacheHeaders) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });

        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });

        // @supabase/ssr v0.10+ supplies cache-control headers when a session is refreshed.
        // Apply them to the response to prevent one merchant's refreshed session being cached for another.
        Object.entries(cacheHeaders).forEach(([name, value]) => {
          response.headers.set(name, value);
        });
      }
    }
  });

  await supabase.auth.getUser();
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
