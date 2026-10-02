import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ChatFileAttachment, FileAttachmentUpload } from '../../../shared/attachments.ts';
import { ensureSessionScratch } from '../sessions/scratch/sessionScratch.ts';
import { badRequest, notFound } from '../../platform/http/errors.ts';

const ID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
interface StoredAttachment { attachment: ChatFileAttachment; filename: string }

function attachmentsRoot(sessionId: string, create = false): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(sessionId)) badRequest('Invalid session id');
  const scratch = ensureSessionScratch(sessionId);
  if (fs.lstatSync(scratch).isSymbolicLink()) badRequest('Invalid scratch directory');
  const root = path.join(scratch, 'attachments');
  if (create && !fs.existsSync(root)) fs.mkdirSync(root, { mode: 0o700 });
  if (fs.existsSync(root) && (fs.lstatSync(root).isSymbolicLink() || !fs.lstatSync(root).isDirectory())) badRequest('Invalid attachment directory');
  return root;
}

function attachmentDirectory(sessionId: string, id: string): string {
  if (!ID_PATTERN.test(id)) badRequest('Invalid attachment id');
  return path.join(attachmentsRoot(sessionId), id);
}

export async function storeAttachment(sessionId: string, upload: FileAttachmentUpload): Promise<{ attachment: ChatFileAttachment; absolutePath: string }> {
  const root = attachmentsRoot(sessionId, true);
  const id = randomUUID();
  const directory = path.join(root, id);
  const filename = upload.name.replace(/\\/g, '/').split('/').at(-1)!.replace(/[\x00-\x1f\x7f]/g, '_').slice(-180);
  const safeFilename = filename && filename !== '.' && filename !== '..' && filename !== '.sylph-metadata' ? filename : 'attachment';
  const absolutePath = path.join(directory, safeFilename);
  const attachment: ChatFileAttachment = {
    id, name: upload.name, mimeType: upload.mimeType, size: upload.size,
    url: `/api/sessions/${encodeURIComponent(sessionId)}/attachments/${id}`,
  };
  await fs.promises.mkdir(directory, { mode: 0o700 });
  try {
    await fs.promises.writeFile(absolutePath, Buffer.from(upload.data, 'base64'), { mode: 0o600, flag: 'wx' });
    // The reserved metadata name is remapped above so uploads cannot overwrite it.
    await fs.promises.writeFile(path.join(directory, '.sylph-metadata'), JSON.stringify({ attachment, filename: safeFilename }), { mode: 0o600, flag: 'wx' });
    return { attachment, absolutePath };
  } catch (error) {
    await fs.promises.rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export async function readStoredAttachment(sessionId: string, id: string): Promise<{ attachment: ChatFileAttachment; absolutePath: string }> {
  const directory = attachmentDirectory(sessionId, id);
  try {
    if (fs.lstatSync(directory).isSymbolicLink()) badRequest('Invalid attachment directory');
    const metadataPath = path.join(directory, '.sylph-metadata');
    if (fs.lstatSync(metadataPath).isSymbolicLink()) badRequest('Invalid attachment metadata');
    const stored: StoredAttachment = JSON.parse(await fs.promises.readFile(metadataPath, 'utf8'));
    if (!stored.filename || path.basename(stored.filename) !== stored.filename || stored.filename === '.' || stored.filename === '..') badRequest('Invalid attachment path');
    const absolutePath = path.join(directory, stored.filename);
    const stat = await fs.promises.lstat(absolutePath);
    if (stat.isSymbolicLink() || !stat.isFile()) badRequest('Invalid attachment file');
    return { attachment: stored.attachment, absolutePath };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') notFound('Attachment no longer available');
    throw error;
  }
}

export async function readPdfAttachment(sessionId: string, id: string): Promise<{ name: string; data: string } | undefined> {
  const stored = await readStoredAttachment(sessionId, id);
  if (stored.attachment.mimeType !== 'application/pdf') return undefined;
  const data = await fs.promises.readFile(stored.absolutePath);
  // Reject size-changed/non-PDF originals rather than sending arbitrary data as a document.
  if (data.length !== stored.attachment.size || !data.subarray(0, 1024).includes(Buffer.from('%PDF-'))) return undefined;
  return { name: stored.attachment.name, data: data.toString('base64') };
}

export async function removeStoredAttachments(sessionId: string, attachments: ChatFileAttachment[]): Promise<void> {
  await Promise.all(attachments.map((attachment) => fs.promises.rm(attachmentDirectory(sessionId, attachment.id), { recursive: true, force: true })));
}
