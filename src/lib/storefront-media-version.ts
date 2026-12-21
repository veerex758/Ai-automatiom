import { createHash } from 'node:crypto';

/**
 * Stable, opaque cache key for a product media object. The object path itself
 * never reaches the browser, and replacing an image necessarily changes this
 * URL so CDN caches cannot serve the previous product image.
 */
export function getStorefrontProductMediaVersion(productId: string, objectPath: string): string {
  return createHash('sha256')
    .update(productId)
    .update('\0')
    .update(objectPath)
    .digest('hex')
    .slice(0, 16);
}
