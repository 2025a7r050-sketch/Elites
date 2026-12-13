import { File, UploadType } from 'expo-file-system';
import type { ImagePickerAsset } from 'expo-image-picker';
import type { PresignMediaResponse } from '../types/api';
import { apiRequest } from './apiClient';

const EXTENSION_MIME_MAP: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};

export function resolveAssetMimeType(asset: ImagePickerAsset): string {
  if (asset.mimeType && Object.values(EXTENSION_MIME_MAP).includes(asset.mimeType)) {
    return asset.mimeType;
  }

  const uriExt = asset.uri.split('.').pop()?.split('?')[0]?.toLowerCase() ?? '';
  if (uriExt in EXTENSION_MIME_MAP) {
    return EXTENSION_MIME_MAP[uriExt]!;
  }

  return asset.type === 'video' ? 'video/mp4' : 'image/jpeg';
}

export async function uploadMediaAssetToGroup(
  groupId: string,
  asset: ImagePickerAsset,
  onProgress?: (fraction: number) => void,
): Promise<{
  mediaKey: string;
  mediaType: 'IMAGE' | 'VIDEO';
}> {
  const mimeType = resolveAssetMimeType(asset);
  const file = new File(asset.uri);
  const fileSizeBytes = asset.fileSize ?? file.size;

  if (!fileSizeBytes || fileSizeBytes <= 0) {
    throw new Error('Selected media file size could not be determined');
  }

  const ext = mimeType.split('/')[1] === 'quicktime' ? 'mov' : mimeType.split('/')[1] ?? 'bin';
  const fileName = asset.fileName?.trim() || `upload-${Date.now()}.${ext}`;

  const presign = await apiRequest<PresignMediaResponse>('/api/v1/media/presign', {
    method: 'POST',
    body: {
      groupId,
      fileName,
      mimeType,
      fileSizeBytes,
    },
  });

  const task = file.createUploadTask(presign.uploadUrl, {
    httpMethod: 'PUT',
    uploadType: UploadType.BINARY_CONTENT,
    headers: {
      ...presign.requiredHeaders,
    },
    onProgress: ({ bytesSent, totalBytes }) => {
      if (onProgress && totalBytes > 0) {
        onProgress(Math.min(1, bytesSent / totalBytes));
      }
    },
  });

  const uploadResult = await task.uploadAsync();
  if (uploadResult.status < 200 || uploadResult.status >= 300) {
    throw new Error(`Direct media upload failed with status ${uploadResult.status}`);
  }

  return {
    mediaKey: presign.mediaKey,
    mediaType: presign.mediaType,
  };
}
