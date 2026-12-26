import { describe, expect, it } from 'vitest';
import { inspectProductImage, sanitizeProductImage, MAX_PRODUCT_IMAGE_BYTES } from './product-media';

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


function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((total, part) => total + part.length, 0);
  const output = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function pngChunk(type: string, payload: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + payload.length);
  new DataView(chunk.buffer).setUint32(0, payload.length, false);
  chunk.set(new TextEncoder().encode(type), 4);
  chunk.set(payload, 8);
  return chunk;
}

function pngWithMetadata(): Uint8Array {
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, 64, false);
  new DataView(header.buffer).setUint32(4, 48, false);
  header[8] = 8;
  header[9] = 2;
  return concatBytes(
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('eXIf', new TextEncoder().encode('GPS-METADATA')),
    pngChunk('tEXt', new TextEncoder().encode('Comment\\0private-note')),
    pngChunk('IDAT', new Uint8Array([1, 2, 3])),
    pngChunk('IEND', new Uint8Array())
  );
}

function jpegSegment(marker: number, payload: Uint8Array): Uint8Array {
  const length = payload.length + 2;
  return concatBytes(
    new Uint8Array([0xff, marker, (length >> 8) & 0xff, length & 0xff]),
    payload
  );
}

function jpegWithMetadata(): Uint8Array {
  return concatBytes(
    new Uint8Array([0xff, 0xd8]),
    jpegSegment(0xe1, new TextEncoder().encode('Exif\\0\\0GPS-METADATA')),
    jpegSegment(0xc0, new Uint8Array([8, 0, 8, 0, 8, 1, 1, 0x11, 0])),
    jpegSegment(0xda, new Uint8Array([1, 1, 0, 0, 63, 0])),
    new Uint8Array([0x11, 0x22, 0xff, 0x00, 0x33, 0xff, 0xd9])
  );
}

function webpChunk(type: string, payload: Uint8Array): Uint8Array {
  const paddedSize = payload.length + (payload.length & 1);
  const chunk = new Uint8Array(8 + paddedSize);
  chunk.set(new TextEncoder().encode(type), 0);
  new DataView(chunk.buffer).setUint32(4, payload.length, true);
  chunk.set(payload, 8);
  return chunk;
}

function webpWithMetadata(): Uint8Array {
  const vp8x = new Uint8Array(10);
  vp8x[0] = 0x0c;
  const chunks = [
    webpChunk('VP8X', vp8x),
    webpChunk('EXIF', new TextEncoder().encode('GPS-METADATA')),
    webpChunk('XMP ', new TextEncoder().encode('XMP-PRIVATE-DATA')),
    webpChunk('JUNK', new TextEncoder().encode('UNKNOWN-PRIVATE-DATA')),
    webpChunk('VP8 ', new Uint8Array(10))
  ];
  const body = concatBytes(...chunks);
  const output = new Uint8Array(12 + body.length);
  output.set(new TextEncoder().encode('RIFF'), 0);
  new DataView(output.buffer).setUint32(4, output.length - 8, true);
  output.set(new TextEncoder().encode('WEBP'), 8);
  output.set(body, 12);
  return output;
}

describe('sanitizeProductImage', () => {
  it('removes PNG EXIF and text chunks while preserving image chunks', () => {
    const sanitized = sanitizeProductImage(pngWithMetadata(), 'image/png');
    expect(sanitized).not.toBeNull();
    const text = new TextDecoder().decode(sanitized!);
    expect(text).not.toContain('eXIf');
    expect(text).not.toContain('tEXt');
    expect(text).not.toContain('GPS-METADATA');
    expect(text).toContain('IHDR');
    expect(text).toContain('IDAT');
    expect(text).toContain('IEND');
  });

  it('removes JPEG application metadata and comments but preserves scan data', () => {
    const sanitized = sanitizeProductImage(jpegWithMetadata(), 'image/jpeg');
    expect(sanitized).not.toBeNull();
    const text = new TextDecoder().decode(sanitized!);
    expect(text).not.toContain('Exif');
    expect(text).not.toContain('GPS-METADATA');
    expect(sanitized).toContain(0xff);
    expect(sanitized).toContain(0xd9);
  });

  it('removes WebP EXIF/XMP chunks and clears VP8X metadata flags', () => {
    const sanitized = sanitizeProductImage(webpWithMetadata(), 'image/webp');
    expect(sanitized).not.toBeNull();
    const text = new TextDecoder().decode(sanitized!);
    expect(text).not.toContain('EXIF');
    expect(text).not.toContain('XMP ');
    expect(text).not.toContain('GPS-METADATA');
    expect(text).not.toContain('XMP-PRIVATE-DATA');
    expect(text).not.toContain('JUNK');
    expect(text).not.toContain('UNKNOWN-PRIVATE-DATA');
    expect(sanitized![20] & 0x0c).toBe(0);
    expect(text).toContain('VP8 ');
  });

  it('rejects malformed image containers rather than storing an unprocessed upload', () => {
    expect(sanitizeProductImage(pngHeader(10, 10), 'image/png')).toBeNull();
    expect(sanitizeProductImage(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 'image/jpeg')).toBeNull();
    expect(sanitizeProductImage(new TextEncoder().encode('not a RIFF image'), 'image/webp')).toBeNull();
  });
});
