import 'server-only';
import { getCommerceSupabaseAdminSecret } from './admin-config';

import { createClient } from '@supabase/supabase-js';
import { getCommerceSupabasePublicConfig } from './config';

export function createCommerceAdminClient() {
  const config = getCommerceSupabasePublicConfig();
  const secret = getCommerceSupabaseAdminSecret();

  if (!config || !secret) {
    throw new Error('Commerce Supabase server credentials are not configured.');
  }

  return createClient(config.url, secret, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { 'X-Client-Info': 'commerce-product-media' } }
  });
}
