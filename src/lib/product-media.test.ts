import { describe, expect, it } from 'vitest';
import { inspectProductImage, MAX_PRODUCT_IMAGE_BYTES } from './product-media';

function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

describe('inspectProductImage', () => {
  it('recognizes a PNG by its signature and bounded dimensions', () => {
    expect(inspectProductImage(pngHeader(1200, 900), 'image/png')).toEqual({
      contentType: 'image/png', extension: 'png', width: 1200, height: 900
    });
  });

  it('rejects a mismatched declared MIME type', () => {
    expect(inspectProductImage(pngHeader(1200, 900), 'image/jpeg')).toBeNull();
  });

  it('rejects unsafe dimensions and decompression-bomb-sized headers', () => {
    expect(inspectProductImage(pngHeader(9000, 9000), 'image/png')).toBeNull();
    expect(inspectProductImage(pngHeader(4096, 4096), 'image/png')).toBeNull();
  });

  it('rejects SVG and unsupported binary data', () => {
    expect(inspectProductImage(new TextEncoder().encode('<svg></svg>'), 'image/svg+xml')).toBeNull();
    expect(inspectProductImage(new Uint8Array(64).fill(7), 'image/png')).toBeNull();
  });

  it('rejects oversized uploads before parsing', () => {
    expect(inspectProductImage(new Uint8Array(MAX_PRODUCT_IMAGE_BYTES + 1), 'image/png')).toBeNull();
  });
});
