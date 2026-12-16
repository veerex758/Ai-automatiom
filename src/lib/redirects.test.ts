import { describe, expect, it } from 'vitest';
import { safeInternalPath } from './redirects';

describe('safeInternalPath', () => {
  it('keeps a local path and its query parameters', () => {
    expect(safeInternalPath('/invite/accept?token=abc')).toBe('/invite/accept?token=abc');
  });

  it('rejects protocol-relative external destinations', () => {
    expect(safeInternalPath('//evil.example/path')).toBe('/dashboard');
  });

  it('rejects absolute external URLs', () => {
    expect(safeInternalPath('https://evil.example/path')).toBe('/dashboard');
  });

  it('rejects backslash and control-character path tricks', () => {
    expect(safeInternalPath('/\\\\evil.example')).toBe('/dashboard');
    expect(safeInternalPath('/path\nnext')).toBe('/dashboard');
  });

  it('uses the supplied fallback for empty or oversized values', () => {
    expect(safeInternalPath('', '/onboarding')).toBe('/onboarding');
    expect(safeInternalPath('/' + 'a'.repeat(2048))).toBe('/dashboard');
  });
});
