import 'server-only';

import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { getCommerceSupabasePublicConfig } from './config';

export async function createSupabaseServerClient() {
  const config = getCommerceSupabasePublicConfig();

  if (!config) {
    throw new Error('Commerce Supabase URL and publishable key must be configured.');
  }

  const cookieStore = await cookies();

  return createServerClient(config.url, config.publishableKey, {
    // Authenticated PostgREST responses contain tenant-scoped data. Never let
    // the Next.js Data Cache reuse a membership, role or business query across
    // requests; browser/server session cookies are part of the security boundary.
    global: {
      fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' })
    },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Server Components cannot always write cookies; middleware refreshes the session.
        }
      }
    }
  });
}
