export const PRODUCT_MEDIA_BUCKET = 'commerce-product-media';
export const MAX_PRODUCT_IMAGE_BYTES = 4 * 1024 * 1024;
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


function joinSegments(segments: Uint8Array[]): Uint8Array {
  const totalLength = segments.reduce((sum, segment) => sum + segment.byteLength, 0);
  const output = new Uint8Array(totalLength);
  let offset = 0;
  for (const segment of segments) {
    output.set(segment, offset);
    offset += segment.byteLength;
  }
  return output;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, false);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true);
}

function writeUint32LE(bytes: Uint8Array, offset: number, value: number): void {
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(offset, value, true);
}

function sanitizePng(bytes: Uint8Array): Uint8Array | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 20 || signature.some((value, index) => bytes[index] !== value)) return null;

  // Keep critical image chunks and rendering-related color/transparency chunks.
  // Drop EXIF, textual, timestamp, animation and unknown ancillary chunks.
  const safeAncillaryChunks = new Set([
    'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'bKGD',
    'hIST', 'tRNS', 'pHYs', 'sPLT'
  ]);
  const segments: Uint8Array[] = [bytes.subarray(0, 8)];
  let offset = 8;
  let sawHeader = false;
  let sawData = false;
  let sawEnd = false;

  while (offset + 12 <= bytes.length) {
    const length = readUint32BE(bytes, offset);
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > bytes.length) return null;

    const type = ascii(bytes, offset + 4, 4);
    if (!sawHeader && type !== 'IHDR') return null;
    if (type === 'IHDR') {
      if (sawHeader || offset !== 8 || length !== 13) return null;
      sawHeader = true;
    }
    if (type === 'IDAT') sawData = true;

    const isCritical = (type.charCodeAt(0) & 0x20) === 0;
    if (isCritical || safeAncillaryChunks.has(type)) {
      segments.push(bytes.subarray(offset, chunkEnd));
    }

    offset = chunkEnd;
    if (type === 'IEND') {
      if (length !== 0 || !sawHeader || !sawData) return null;
      sawEnd = true;
      break;
    }
  }

  if (!sawEnd) return null;
  return joinSegments(segments);
}

function sanitizeJpeg(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const segments: Uint8Array[] = [bytes.subarray(0, 2)];
  const startOfFrame = new Set([
    0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7,
    0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf
  ]);
  let offset = 2;
  let sawFrame = false;
  let sawScan = false;
  let sawEnd = false;

  while (offset < bytes.length) {
    const markerStart = offset;
    if (bytes[offset] !== 0xff) return null;
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) return null;
    const marker = bytes[offset];
    offset += 1;
    if (marker === 0x00) return null;

    if (marker === 0xd9) {
      segments.push(bytes.subarray(markerStart, offset));
      sawEnd = true;
      break;
    }

    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      segments.push(bytes.subarray(markerStart, offset));
      continue;
    }

    if (offset + 1 >= bytes.length) return null;
    const segmentLength = (bytes[offset] << 8) | bytes[offset + 1];
    const segmentEnd = offset + segmentLength;
    if (segmentLength < 2 || segmentEnd > bytes.length) return null;

    if (startOfFrame.has(marker)) sawFrame = true;

    if (marker === 0xda) {
      segments.push(bytes.subarray(markerStart, segmentEnd));
      sawScan = true;

      // Scan data can contain marker-like bytes. Ignore stuffed FF00 and
      // restart markers; the first other marker starts the next JPEG segment.
      let scanOffset = segmentEnd;
      let foundFollowingMarker = false;
      while (scanOffset < bytes.length) {
        if (bytes[scanOffset] !== 0xff) {
          scanOffset += 1;
          continue;
        }

        let next = scanOffset + 1;
        while (next < bytes.length && bytes[next] === 0xff) next += 1;
        if (next >= bytes.length) return null;
        const scanMarker = bytes[next];
        if (scanMarker === 0x00 || (scanMarker >= 0xd0 && scanMarker <= 0xd7)) {
          scanOffset = next + 1;
          continue;
        }

        segments.push(bytes.subarray(segmentEnd, scanOffset));
        offset = scanOffset;
        foundFollowingMarker = true;
        break;
      }
      if (!foundFollowingMarker) return null;
      continue;
    }

    // Keep JFIF, ICC color profiles and Adobe color-transform markers.
    // Strip EXIF/XMP, IPTC/Photoshop, comments and other application metadata.
    const isApplicationMarker = marker >= 0xe0 && marker <= 0xef;
    const keepApplicationMarker = marker === 0xe0 || marker === 0xe2 || marker === 0xee;
    const isComment = marker === 0xfe;
    if (!isComment && (!isApplicationMarker || keepApplicationMarker)) {
      segments.push(bytes.subarray(markerStart, segmentEnd));
    }

    offset = segmentEnd;
  }

  if (!sawFrame || !sawScan || !sawEnd) return null;
  return joinSegments(segments);
}

function sanitizeWebp(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 20 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null;
  const riffEnd = 8 + readUint32LE(bytes, 4);
  if (riffEnd > bytes.length || riffEnd < 20) return null;

  const chunks: Uint8Array[] = [];
  const safeChunks = new Set([
    'VP8X', 'ICCP', 'ALPH', 'VP8 ', 'VP8L', 'ANIM', 'ANMF'
  ]);
  let offset = 12;
  let hasImageData = false;
  while (offset + 8 <= riffEnd) {
    const type = ascii(bytes, offset, 4);
    const size = readUint32LE(bytes, offset + 4);
    const payloadStart = offset + 8;
    const payloadEnd = payloadStart + size;
    const paddedEnd = payloadEnd + (size & 1);
    if (paddedEnd > riffEnd) return null;

    if (type === 'VP8 ' || type === 'VP8L' || type === 'ANMF') hasImageData = true;
    // Keep only standardized image reconstruction/colour chunks. Unknown
    // chunks are optional in WebP and may carry arbitrary private metadata.
    if (safeChunks.has(type)) {
      const chunk = bytes.slice(offset, paddedEnd);
      if (type === 'VP8X') {
        if (size < 10) return null;
        // VP8X feature flags: clear EXIF (bit 3) and XMP (bit 2).
        chunk[8] &= ~0x0c;
      }
      chunks.push(chunk);
    }
    offset = paddedEnd;
  }

  if (offset !== riffEnd || !hasImageData) return null;
  const totalLength = 12 + chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const output = new Uint8Array(totalLength);
  output.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], 0);
  writeUint32LE(output, 4, totalLength - 8);
  let outputOffset = 12;
  for (const chunk of chunks) {
    output.set(chunk, outputOffset);
    outputOffset += chunk.byteLength;
  }
  return output;
}

/**
 * Removes embedded descriptive/location metadata before an uploaded image is
 * made available on a public storefront. It preserves image data and the
 * color-profile chunks needed for consistent rendering.
 */
export function sanitizeProductImage(bytes: Uint8Array, contentType: string): Uint8Array | null {
  if (bytes.byteLength > MAX_PRODUCT_IMAGE_BYTES) return null;
  if (contentType === 'image/png') return sanitizePng(bytes);
  if (contentType === 'image/jpeg') return sanitizeJpeg(bytes);
  if (contentType === 'image/webp') return sanitizeWebp(bytes);
  return null;
}
