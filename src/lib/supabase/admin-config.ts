export type CommerceSupabaseAdminEnvironment = {
  VERCEL_ENV?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  COMMERCE_SUPABASE_SECRET_KEY?: string;
};

/**
 * Preview uses the isolated rehearsal project's service-role key.
 * It deliberately never falls back to the shared Commerce secret, which may
 * belong to Production. Production and local development keep the existing
 * Commerce-specific server secret.
 */
export function getCommerceSupabaseAdminSecret(
  env: Record<string, string | undefined> = process.env
): string | null {
  const value = env.VERCEL_ENV === 'preview'
    ? env.SUPABASE_SERVICE_ROLE_KEY
    : env.COMMERCE_SUPABASE_SECRET_KEY;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
