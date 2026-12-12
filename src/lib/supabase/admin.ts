import 'server-only';

import { createClient } from '@supabase/supabase-js';

export function createCommerceAdminClient() {
  const url = process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_URL;
  const secret = process.env.COMMERCE_SUPABASE_SECRET_KEY;

  if (!url || !secret) {
    throw new Error('Commerce Supabase server credentials are not configured.');
  }

  return createClient(url, secret, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { 'X-Client-Info': 'commerce-product-media' } }
  });
}
