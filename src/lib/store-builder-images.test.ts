import { describe, expect, it } from 'vitest';
import {
  createStoreBuilderAiImageRegistryRecord,\n  getStoreBuilderAiImageContentType,
  getStoreBuilderAiImageExtension,
  getStoreBuilderAiImageObjectPath,
  parseStoreBuilderAiImageAssetIds
} from './store-builder-images';

const WORKSPACE_ID = '123e4567-e89b-12d3-a456-426614174000';
const STORE_ID = '123e4567-e89b-12d3-a456-426614174001';
const IMAGE_ID = '123e4567-e89b-12d3-a456-426614174002';

describe('Store Builder private image references', () => {
  it('treats an omitted image list as an empty list', () => {
    expect(parseStoreBuilderAiImageAssetIds(undefined)).toEqual([]);
  });

  it('accepts at most three unique UUID image IDs and normalizes their case', () => {
    expect(parseStoreBuilderAiImageAssetIds([IMAGE_ID.toUpperCase()])).toEqual([IMAGE_ID]);
    expect(parseStoreBuilderAiImageAssetIds([
      IMAGE_ID,
      '123e4567-e89b-12d3-a456-426614174003',
      '123e4567-e89b-12d3-a456-426614174004'
    ])).toHaveLength(3);
  });

  it('rejects more than three images, duplicate IDs and malformed identifiers', () => {
    expect(parseStoreBuilderAiImageAssetIds([IMAGE_ID, IMAGE_ID, IMAGE_ID, IMAGE_ID])).toBeNull();
    expect(parseStoreBuilderAiImageAssetIds([IMAGE_ID, IMAGE_ID])).toBeNull();
    expect(parseStoreBuilderAiImageAssetIds(['../../private/object'])).toBeNull();
    expect(parseStoreBuilderAiImageAssetIds([null])).toBeNull();
  });

  it('maps only approved raster image MIME types and extensions', () => {
    expect(getStoreBuilderAiImageExtension('image/jpeg')).toBe('jpg');
    expect(getStoreBuilderAiImageExtension('image/png')).toBe('png');
    expect(getStoreBuilderAiImageExtension('image/webp')).toBe('webp');
    expect(getStoreBuilderAiImageExtension('image/svg+xml')).toBeNull();
    expect(getStoreBuilderAiImageContentType('jpg')).toBe('image/jpeg');
    expect(getStoreBuilderAiImageContentType('svg')).toBeNull();
  });

  it('persists the same asset ID used by the private object path', () => {
    const record = createStoreBuilderAiImageRegistryRecord({
      assetId: IMAGE_ID,
      workspaceId: WORKSPACE_ID,
      storeId: STORE_ID,
      objectPath: WORKSPACE_ID + '/' + STORE_ID + '/' + IMAGE_ID + '.png',
      contentType: 'image/png',
      fileSize: 2048,
      createdBy: '123e4567-e89b-12d3-a456-426614174009'
    });

    expect(record.id).toBe(IMAGE_ID);
    expect(record.object_path).toContain('/' + record.id + '.png');
    expect(record.workspace_id).toBe(WORKSPACE_ID);
    expect(record.store_id).toBe(STORE_ID);
  });

  it('builds an exact workspace/store/asset path and rejects unsafe path inputs', () => {
    expect(getStoreBuilderAiImageObjectPath(WORKSPACE_ID, STORE_ID, IMAGE_ID, 'jpg'))
      .toBe(WORKSPACE_ID + '/' + STORE_ID + '/' + IMAGE_ID + '.jpg');
    expect(getStoreBuilderAiImageObjectPath('../../workspace', STORE_ID, IMAGE_ID, 'jpg')).toBeNull();
    expect(getStoreBuilderAiImageObjectPath(WORKSPACE_ID, STORE_ID, IMAGE_ID, '../jpg')).toBeNull();
  });
});
