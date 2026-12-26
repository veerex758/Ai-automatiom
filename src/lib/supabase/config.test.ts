import { describe, expect, it } from 'vitest';
import { getCommerceSupabasePublicConfig } from './config';

const projectRef = 'abcdefghijklmnopqrst';
const validRemoteEnv = {
  NEXT_PUBLIC_COMMERCE_SUPABASE_URL: `https://${projectRef}.supabase.co`,
  NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  COMMERCE_SUPABASE_PROJECT_REF: projectRef
};

describe('Commerce Supabase project binding', () => {
  it('allows public pages to render when both public values are absent', () => {
    expect(getCommerceSupabasePublicConfig({})).toBeNull();
  });

  it('rejects partial public configuration', () => {
    expect(() => getCommerceSupabasePublicConfig({
      NEXT_PUBLIC_COMMERCE_SUPABASE_URL: 'https://example.supabase.co'
    })).toThrow(/configured together/);
  });

  it('allows the local Supabase stack without a remote project reference', () => {
    expect(getCommerceSupabasePublicConfig({
      NEXT_PUBLIC_COMMERCE_SUPABASE_URL: 'http://127.0.0.1:54321/',
      NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY: 'local-anon-key'
    })).toEqual({
      url: 'http://127.0.0.1:54321',
      publishableKey: 'local-anon-key'
    });
  });

  it('accepts a remote URL only when it matches the declared Commerce project', () => {
    expect(getCommerceSupabasePublicConfig(validRemoteEnv)).toEqual({
      url: `https://${projectRef}.supabase.co`,
      publishableKey: 'sb_publishable_test'
    });
  });

  it('rejects a URL that points at a different project', () => {
    expect(() => getCommerceSupabasePublicConfig({
      ...validRemoteEnv,
      NEXT_PUBLIC_COMMERCE_SUPABASE_URL: 'https://proofportsharedproject.supabase.co'
    })).toThrow(/does not match COMMERCE_SUPABASE_PROJECT_REF/);
  });

  it('requires HTTPS for remote projects', () => {
    expect(() => getCommerceSupabasePublicConfig({
      ...validRemoteEnv,
      NEXT_PUBLIC_COMMERCE_SUPABASE_URL: `http://${projectRef}.supabase.co`
    })).toThrow(/must use HTTPS/);
  });

  it('requires a valid project reference for remote projects', () => {
    expect(() => getCommerceSupabasePublicConfig({
      ...validRemoteEnv,
      COMMERCE_SUPABASE_PROJECT_REF: ''
    })).toThrow(/valid Commerce Supabase project reference/);
  });

  it('rejects project URLs containing credentials, query strings, fragments or paths', () => {
    for (const url of [
      `https://user:pass@${projectRef}.supabase.co`,
      `https://${projectRef}.supabase.co?project=other`,
      `https://${projectRef}.supabase.co/#fragment`,
      `https://${projectRef}.supabase.co/other-path`
    ]) {
      expect(() => getCommerceSupabasePublicConfig({
        ...validRemoteEnv,
        NEXT_PUBLIC_COMMERCE_SUPABASE_URL: url
      })).toThrow();
    }
  });
});
