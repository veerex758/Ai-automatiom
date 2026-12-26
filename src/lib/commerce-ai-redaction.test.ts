import { describe, expect, it } from 'vitest';
import { redactCommerceAiSensitiveText, redactCommerceAiValues } from './commerce-ai-redaction';

describe('Commerce AI sensitive text redaction', () => {
  it('redacts Paystack, Flutterwave, webhook, bearer and labelled credentials', () => {
    const input = [
      'PAYSTACK sk_test_1234567890abcdefghijkl',
      'Flutterwave FLWSECK_TEST-1234567890abcdefghijkl',
      'Webhook whsec_1234567890abcdefghijkl',
      'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789',
      'api_key=plain-secret-value-123456',
      'password: "another-secret-value-123"'
    ].join('\n');

    const result = redactCommerceAiSensitiveText(input);
    expect(result).not.toContain('sk_test_');
    expect(result).not.toContain('FLWSECK_TEST-');
    expect(result).not.toContain('whsec_');
    expect(result).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789');
    expect(result).not.toContain('plain-secret-value-123456');
    expect(result).not.toContain('another-secret-value-123');
    expect(result).toContain('[REDACTED');
  });

  it('redacts nested text values while preserving numbers and booleans', () => {
    const result = redactCommerceAiValues({
      message: 'Secret key: very-secret-value-12345',
      nested: ['normal store description', 'sk_live_1234567890abcdefghijkl'],
      count: 3,
      enabled: true
    });
    expect(result.message).toBe('Secret key=[REDACTED]');
    expect(result.nested[0]).toBe('normal store description');
    expect(result.nested[1]).toBe('[REDACTED CREDENTIAL]');
    expect(result.count).toBe(3);
    expect(result.enabled).toBe(true);
  });
});
