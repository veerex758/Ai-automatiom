import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { getCommerceSupabasePublicConfig } from './config';

/** Refresh the merchant session on the selected pass-through or rewrite response. */
export async function updateSupabaseSession(
  request: NextRequest,
  createResponse: () => NextResponse = () => NextResponse.next({ request })
) {
  const config = getCommerceSupabasePublicConfig();
  if (!config) return createResponse();

  let response = createResponse();
  const supabase = createServerClient(config.url, config.publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, cacheHeaders) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });

        // Rebuild the same response shape (rewrite or pass-through) after
        // mutating request cookies, then attach refreshed session cookies.
        response = createResponse();
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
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
