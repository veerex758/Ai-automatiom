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
