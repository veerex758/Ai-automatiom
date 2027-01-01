import { describe, expect, it } from 'vitest';
import { getCommerceSupabaseAdminSecret } from './admin-config';

describe('Commerce Supabase privileged key selection', () => {
  it('uses the rehearsal service-role key in Vercel Preview', () => {
    expect(getCommerceSupabaseAdminSecret({
      VERCEL_ENV: 'preview',
      SUPABASE_SERVICE_ROLE_KEY: ' rehearsal-service-role ',
      COMMERCE_SUPABASE_SECRET_KEY: 'legacy-shared-secret'
    })).toBe('rehearsal-service-role');
  });

  it('fails closed in Preview instead of falling back to the shared Commerce secret', () => {
    expect(getCommerceSupabaseAdminSecret({
      VERCEL_ENV: 'preview',
      COMMERCE_SUPABASE_SECRET_KEY: 'legacy-shared-secret'
    })).toBeNull();
  });

  it('keeps Production on its existing Commerce-specific secret', () => {
    expect(getCommerceSupabaseAdminSecret({
      VERCEL_ENV: 'production',
      SUPABASE_SERVICE_ROLE_KEY: 'rehearsal-service-role',
      COMMERCE_SUPABASE_SECRET_KEY: 'production-commerce-secret'
    })).toBe('production-commerce-secret');
  });

  it('uses the Commerce-specific secret for local development', () => {
    expect(getCommerceSupabaseAdminSecret({
      COMMERCE_SUPABASE_SECRET_KEY: 'local-commerce-secret'
    })).toBe('local-commerce-secret');
  });
});
