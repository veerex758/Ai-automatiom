export const STORE_BUILDER_AI_IMAGE_BUCKET = 'commerce-ai-staging-media';
export const MAX_STORE_BUILDER_AI_IMAGES = 3;
export const MAX_STORE_BUILDER_AI_IMAGE_BYTES = 4 * 1024 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type StoreBuilderAiImage = {
  assetId: string;
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  extension: 'jpg' | 'png' | 'webp';
};

export function parseStoreBuilderAiImageAssetIds(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_STORE_BUILDER_AI_IMAGES) return null;
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string' || !UUID.test(item)) return null;
    const normalized = item.toLowerCase();
    if (seen.has(normalized)) return null;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

export function getStoreBuilderAiImageExtension(contentType: string): StoreBuilderAiImage['extension'] | null {
  if (contentType === 'image/jpeg') return 'jpg';
  if (contentType === 'image/png') return 'png';
  if (contentType === 'image/webp') return 'webp';
  return null;
}

export function getStoreBuilderAiImageContentType(extension: string): StoreBuilderAiImage['contentType'] | null {
  if (extension === 'jpg') return 'image/jpeg';
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  return null;
}

export function getStoreBuilderAiImageObjectPath(
  workspaceId: string,
  storeId: string,
  assetId: string,
  extension: string
): string | null {
  if (!UUID.test(workspaceId) || !UUID.test(storeId) || !UUID.test(assetId)
    || !['jpg', 'png', 'webp'].includes(extension)) return null;
  return workspaceId.toLowerCase() + '/' + storeId.toLowerCase() + '/' + assetId.toLowerCase() + '.' + extension;
}


export function createStoreBuilderAiImageRegistryRecord(input: {
  assetId: string;
  workspaceId: string;
  storeId: string;
  objectPath: string;
  contentType: StoreBuilderAiImage['contentType'];
  fileSize: number;
  createdBy: string;
}) {
  return {
    id: input.assetId,
    workspace_id: input.workspaceId,
    store_id: input.storeId,
    object_path: input.objectPath,
    content_type: input.contentType,
    file_size: input.fileSize,
    created_by: input.createdBy
  };
}
