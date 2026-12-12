export const PRODUCT_MEDIA_BUCKET = 'commerce-product-media';
export const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_PRODUCT_IMAGE_DIMENSION = 4096;
export const MAX_PRODUCT_IMAGE_PIXELS = 16_000_000;

export type ProductImageType = {
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  extension: 'jpg' | 'png' | 'webp';
  width: number;
  height: number;
};

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

function dimensionsAreSafe(width: number, height: number): boolean {
  return Number.isInteger(width)
    && Number.isInteger(height)
    && width > 0
    && height > 0
    && width <= MAX_PRODUCT_IMAGE_DIMENSION
    && height <= MAX_PRODUCT_IMAGE_DIMENSION
    && width * height <= MAX_PRODUCT_IMAGE_PIXELS;
}

function inspectPng(bytes: Uint8Array): ProductImageType | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((value, index) => bytes[index] !== value)) return null;
  if (ascii(bytes, 12, 4) !== 'IHDR') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return dimensionsAreSafe(width, height)
    ? { contentType: 'image/png', extension: 'png', width, height }
    : null;
}

function inspectJpeg(bytes: Uint8Array): ProductImageType | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const startOfFrame = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  let offset = 2;

  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) return null;
    const marker = bytes[offset];
    offset += 1;

    if (marker === 0xd9 || marker === 0xda) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 1 >= bytes.length) return null;

    const segmentLength = (bytes[offset] << 8) | bytes[offset + 1];
    if (segmentLength < 2 || offset + segmentLength > bytes.length) return null;

    if (startOfFrame.has(marker)) {
      if (segmentLength < 7) return null;
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      return dimensionsAreSafe(width, height)
        ? { contentType: 'image/jpeg', extension: 'jpg', width, height }
        : null;
    }

    offset += segmentLength;
  }
  return null;
}

function inspectWebp(bytes: Uint8Array): ProductImageType | null {
  if (bytes.length < 30 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null;
  const chunk = ascii(bytes, 12, 4);
  let width = 0;
  let height = 0;

  if (chunk === 'VP8X') {
    width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16);
    height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16);
  } else if (chunk === 'VP8L') {
    if (bytes[20] !== 0x2f || bytes.length < 25) return null;
    width = 1 + bytes[21] + ((bytes[22] & 0x3f) << 8);
    height = 1 + ((bytes[22] >> 6) | (bytes[23] << 2) | ((bytes[24] & 0x0f) << 10));
  } else if (chunk === 'VP8 ') {
    if (bytes.length < 30 || bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    width = ((bytes[27] & 0x3f) << 8) | bytes[26];
    height = ((bytes[29] & 0x3f) << 8) | bytes[28];
  } else {
    return null;
  }

  return dimensionsAreSafe(width, height)
    ? { contentType: 'image/webp', extension: 'webp', width, height }
    : null;
}

/**
 * Accepts only PNG/JPEG/WebP bytes with safe dimensions and a matching
 * browser-declared MIME type. SVG and arbitrary remote URLs are not accepted.
 */
export function inspectProductImage(bytes: Uint8Array, declaredType: string): ProductImageType | null {
  if (bytes.byteLength < 24 || bytes.byteLength > MAX_PRODUCT_IMAGE_BYTES) return null;
  const detected = inspectPng(bytes) ?? inspectJpeg(bytes) ?? inspectWebp(bytes);
  if (!detected || detected.contentType !== declaredType.toLowerCase()) return null;
  return detected;
}
