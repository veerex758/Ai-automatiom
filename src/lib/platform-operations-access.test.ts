import { describe, expect, it } from 'vitest';
import { isPlatformOperator } from './platform-operations-access';

describe('platform operations access', () => {
  it('requires an exact user ID allowlist match', () => {
    expect(isPlatformOperator('user-1','user-1,user-2')).toBe(true);
    expect(isPlatformOperator('user-10','user-1,user-2')).toBe(false);
    expect(isPlatformOperator('user-1','')).toBe(false);
    expect(isPlatformOperator('','user-1')).toBe(false);
  });
});
