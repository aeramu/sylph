import {
  attachmentMimeType, isTextAttachment, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS,
  MAX_TEXT_ATTACHMENT_BYTES, MAX_TOTAL_ATTACHMENT_BYTES,
  type ChatFileAttachment, type FileAttachmentUpload,
} from '../../../shared/attachments.ts';
import { badRequest, notFound } from '../../platform/http/errors.ts';
import { getSessionBinding } from '../sessions/workspace/workspaceBindingRepository.ts';
import { readStoredAttachment, removeStoredAttachments, storeAttachment } from './attachmentStore.ts';
import { pdfAttachmentMarker, supportsNativePdf, type AttachmentModel } from './pdfSupport.ts';
import { extractPdfText } from './pdfText.ts';

export function validateFileUploads(value: unknown): FileAttachmentUpload[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ATTACHMENTS) badRequest(`files must be an array of at most ${MAX_ATTACHMENTS} attachments`);
  let total = 0;
  return value.map((file: any) => {
    if (!file || typeof file.name !== 'string' || !file.name.trim() || file.name.length > 255 || /[\x00-\x1f\x7f]/.test(file.name)) badRequest('Invalid attachment name');
    if (typeof file.mimeType !== 'string' || !/^[\w.+-]+\/[\w.+-]+$/.test(file.mimeType)) badRequest('Invalid attachment MIME type');
    if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > MAX_ATTACHMENT_BYTES) badRequest(`${file.name} exceeds the 10 MB attachment limit`);
    if (typeof file.data !== 'string' || file.data.length > Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4 || file.data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(file.data)) badRequest('Invalid attachment data');
    const bytes = Buffer.from(file.data, 'base64');
    if (bytes.length !== file.size || bytes.toString('base64') !== file.data) badRequest('Attachment size does not match its data');
    total += bytes.length;
    if (total > MAX_TOTAL_ATTACHMENT_BYTES) badRequest('Attachments exceed the 16 MB total limit');
    return { name: file.name, mimeType: attachmentMimeType(file.name, file.mimeType), size: file.size, data: file.data };
  });
}

const attribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function prepareFileAttachments(sessionId: string, files: FileAttachmentUpload[], model?: AttachmentModel) {
  const attachments: ChatFileAttachment[] = [];
  const blocks: string[] = [];
  try {
    for (const input of files) {
      const file = { ...input, mimeType: attachmentMimeType(input.name, input.mimeType) };
      const stored = await storeAttachment(sessionId, file);
      const attachment = stored.attachment;
      attachments.push(attachment);
      let content = '';
      if (file.mimeType === 'application/pdf') {
        const extracted = await extractPdfText(Buffer.from(file.data, 'base64'));
        attachment.delivery = supportsNativePdf(model) ? 'native-pdf' : 'text';
        attachment.notice = [
          !supportsNativePdf(model) ? 'This model uses extracted PDF text, not native PDF input.' : '',
          extracted.notice ?? '',
        ].filter(Boolean).join(' ') || undefined;
        content = [pdfAttachmentMarker(attachment.id), 'PDF text fallback (page images/layout are not represented here):', extracted.text || '(No readable text.)', extracted.notice].filter(Boolean).join('\n');
      } else if (isTextAttachment(file.name, file.mimeType) && file.size <= MAX_TEXT_ATTACHMENT_BYTES) {
        const bytes = Buffer.from(file.data, 'base64');
        try {
          content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
          if (content.includes('\0')) throw new Error('Binary file');
          attachment.delivery = 'text';
        } catch { attachment.delivery = 'file'; }
      } else {
        attachment.delivery = 'file';
      }
      if (attachment.delivery === 'file') content = 'Original file attached. Use tools to inspect it at the path above; its binary contents are not embedded in this prompt.';
      blocks.push(`<attachment name="${attribute(file.name)}" path="${attribute(stored.absolutePath)}" mimeType="${attribute(file.mimeType)}">\n${content}\n</attachment>`);
    }
    return { attachments, promptText: blocks.join('\n\n') };
  } catch (error) {
    await removeStoredAttachments(sessionId, attachments);
    throw error;
  }
}

export async function getAttachmentDownload(sessionId: string, id: string) {
  if (!getSessionBinding(sessionId)) notFound('Session not found');
  const stored = await readStoredAttachment(sessionId, id);
  // Files are always downloaded, never executed/embedded as HTML on Sylph's origin.
  return { name: stored.attachment.name.replace(/\\/g, '/').split('/').at(-1)!, absolutePath: stored.absolutePath };
}
