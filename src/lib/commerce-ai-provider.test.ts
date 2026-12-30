import { describe, expect, it } from 'vitest';
import {
  describeCommerceAiProviderFailure,
  getCommerceAiProviderRequestId,
  getCommerceAiRetryAfter
} from './commerce-ai-provider';

describe('Commerce AI provider diagnostics', () => {
  it('distinguishes provider rate limiting from application quota exhaustion', () => {
    expect(describeCommerceAiProviderFailure(429)).toEqual({
      code: 'provider_rate_limited',
      message: 'The AI provider is rate-limiting requests (HTTP 429). Wait before retrying. No action was taken.',
      retryable: true
    });
  });

  it('identifies rejected provider credentials without exposing response content', () => {
    expect(describeCommerceAiProviderFailure(401).code).toBe('provider_credentials_rejected');
    expect(describeCommerceAiProviderFailure(403).retryable).toBe(false);
  });

  it('identifies invalid model and endpoint configuration', () => {
    expect(describeCommerceAiProviderFailure(404).code).toBe('provider_model_or_endpoint_not_found');
    expect(describeCommerceAiProviderFailure(400).code).toBe('provider_request_rejected');
  });

  it('identifies oversized requests and temporary provider outages', () => {
    expect(describeCommerceAiProviderFailure(413).code).toBe('provider_request_too_large');
    expect(describeCommerceAiProviderFailure(503).retryable).toBe(true);
  });

  it('only returns safe, bounded provider request identifiers', () => {
    expect(getCommerceAiProviderRequestId({ get: () => 'req_abc-123' })).toBe('req_abc-123');
    expect(getCommerceAiProviderRequestId({ get: () => 'Bearer secret-token' })).toBeNull();
  });

  it('accepts only numeric bounded retry-after values', () => {
    expect(getCommerceAiRetryAfter({ get: () => '30' })).toBe(30);
    expect(getCommerceAiRetryAfter({ get: () => '999999' })).toBeNull();
    expect(getCommerceAiRetryAfter({ get: () => 'Wed, 30 Dec 2026 07:30:00 GMT' })).toBeNull();
  });
});
