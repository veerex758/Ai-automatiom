import { describe, expect, it } from 'vitest';
import { formatMinorAmount, parseMajorAmount } from './money';

describe('money helpers', () => {
  it('converts decimal major-unit input to minor units', () => {
    expect(parseMajorAmount('12500.75')).toBe(1_250_075);
  });

  it('rejects malformed, negative, or over-limit amounts', () => {
    expect(parseMajorAmount('-5')).toBeNull();
    expect(parseMajorAmount('1.234')).toBeNull();
    expect(parseMajorAmount('1,000')).toBe(100_000);
    expect(parseMajorAmount('1000000001')).toBeNull();
  });

  it('formats minor units using the workspace currency', () => {
    expect(formatMinorAmount(150000, 'NGN')).toContain('1,500');
  });
});
