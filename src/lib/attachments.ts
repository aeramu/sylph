import type { Attachment } from '../types';
import { attachmentMimeType, MAX_ATTACHMENT_BYTES } from '../../shared/attachments';
import { createId } from './id';

export function readFile(file: File): Promise<Attachment> {
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return Promise.reject(new Error(`${file.name} exceeds the 10 MB attachment limit.`));
  }
  return new Promise((resolve, reject) => {
    const mimeType = attachmentMimeType(file.name, file.type);
    const image = mimeType.startsWith('image/');
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      resolve({
        id: createId(), name: file.name, mimeType, size: file.size,
        kind: image ? 'image' : 'file', data: dataUrl.slice(dataUrl.indexOf(',') + 1),
        ...(image ? { previewUrl: dataUrl } : {}),
      });
    };
    reader.onerror = reader.onabort = () => reject(new Error(`Could not read ${file.name}. Try attaching it again.`));
    reader.readAsDataURL(file);
  });
}
