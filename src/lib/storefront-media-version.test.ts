import { describe, expect, it } from 'vitest';
import { getStorefrontProductMediaVersion } from './storefront-media-version';

describe('getStorefrontProductMediaVersion', () => {
  it('returns a deterministic opaque cache key for an unchanged media object', () => {
    const first = getStorefrontProductMediaVersion('product-1', 'workspace/store/image-a.webp');
    expect(first).toMatch(/^[a-f0-9]{16}$/);
    expect(getStorefrontProductMediaVersion('product-1', 'workspace/store/image-a.webp')).toBe(first);
  });

  it('changes the cache key whenever the product or its media object changes', () => {
    const original = getStorefrontProductMediaVersion('product-1', 'workspace/store/image-a.webp');
    expect(getStorefrontProductMediaVersion('product-1', 'workspace/store/image-b.webp')).not.toBe(original);
    expect(getStorefrontProductMediaVersion('product-2', 'workspace/store/image-a.webp')).not.toBe(original);
  });

  it('does not expose the storage object path in the generated key', () => {
    const path = 'workspace-private/store-private/photo.webp';
    expect(getStorefrontProductMediaVersion('product-1', path)).not.toContain(path);
  });
});
