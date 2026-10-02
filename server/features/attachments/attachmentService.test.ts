import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { FileAttachmentUpload } from '../../../shared/attachments.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sylph-attachments-test-'));
vi.mock('../sessions/scratch/sessionScratch.ts', () => ({
  ensureSessionScratch: (id: string) => { const dir = path.join(root, id); fs.mkdirSync(dir, { recursive: true }); return dir; },
}));
vi.mock('../sessions/workspace/workspaceBindingRepository.ts', () => ({ getSessionBinding: (id: string) => id === 'session' ? {} : undefined }));
const { prepareFileAttachments, validateFileUploads, getAttachmentDownload } = await import('./attachmentService.ts');
const { readStoredAttachment, readPdfAttachment, removeStoredAttachments } = await import('./attachmentStore.ts');
const { extractPdfText } = await import('./pdfText.ts');
const { supportsNativePdf } = await import('./pdfSupport.ts');

afterEach(() => { for (const entry of fs.readdirSync(root)) fs.rmSync(path.join(root, entry), { recursive: true, force: true }); });
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

function upload(name: string, bytes: Buffer | string, mimeType = 'application/octet-stream'): FileAttachmentUpload {
  const data = Buffer.from(bytes);
  return { name, mimeType, size: data.length, data: data.toString('base64') };
}

function pdf(text = 'Hello PDF'): Buffer {
  const stream = `BT /F1 12 Tf 50 750 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let output = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => { offsets.push(output.length); output += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = output.length;
  output += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(output);
}

describe('attachment validation', () => {
  it('accepts empty files and detects PDFs without a browser MIME type', () => {
    expect(validateFileUploads([upload('empty.bin', '')])[0].size).toBe(0);
    expect(validateFileUploads([upload('report.PDF', pdf())])[0].mimeType).toBe('application/pdf');
  });
  it('rejects invalid data, names, MIME types, forged sizes, and count/byte limits', () => {
    for (const invalid of [null, {}, { ...upload('a', 'abc'), size: 2 }, { ...upload('a', 'abc'), data: '!!!=' }, { ...upload('a', ''), data: '====' }, upload('bad\nname', ''), { ...upload('a', ''), mimeType: 'text/html\r\n' }]) {
      expect(() => validateFileUploads([invalid])).toThrow();
    }
    expect(() => validateFileUploads([upload('huge', Buffer.alloc(10 * 1024 * 1024 + 1))])).toThrow(/10 MB/);
    const big = upload('big', Buffer.alloc(9 * 1024 * 1024));
    expect(() => validateFileUploads([big, big])).toThrow(/16 MB/);
    expect(() => validateFileUploads(Array(21).fill(upload('empty', '')))).toThrow(/at most 20/);
  });
});

describe('session file attachments', () => {
  it('preserves originals, inlines UTF-8 text, and gives arbitrary binaries tool-accessible paths', async () => {
    const result = await prepareFileAttachments('session', [upload('note.md', '# Note'), upload('archive.zip', Buffer.from([0, 255, 1])), upload('empty.txt', '')]);
    expect(result.attachments.map((file) => file.delivery)).toEqual(['text', 'file', 'text']);
    expect(result.promptText).toContain('# Note');
    expect(result.promptText).toContain('Use tools to inspect');
    const stored = await readStoredAttachment('session', result.attachments[1].id);
    expect(fs.readFileSync(stored.absolutePath)).toEqual(Buffer.from([0, 255, 1]));
    expect(result.promptText).toContain(stored.absolutePath);
    if (process.platform !== 'win32') expect(fs.statSync(stored.absolutePath).mode & 0o777).toBe(0o600);
    expect((await getAttachmentDownload('session', result.attachments[1].id)).absolutePath).toBe(stored.absolutePath);
    await expect(getAttachmentDownload('unknown', result.attachments[1].id)).rejects.toThrow(/Session not found/);
  });
  it('extracts readable PDF text and makes the original available for native delivery', async () => {
    const bytes = pdf();
    expect((await extractPdfText(bytes)).text).toContain('Hello PDF');
    const result = await prepareFileAttachments('session', [upload('report.pdf', bytes)], { api: 'anthropic-messages', provider: 'anthropic', input: ['image'] });
    expect(result.attachments[0].delivery).toBe('native-pdf');
    expect(result.promptText).toContain('Hello PDF');
    expect(result.promptText).toContain(`[[sylph-pdf:${result.attachments[0].id}]]`);
    expect(await readPdfAttachment('session', result.attachments[0].id)).toEqual({ name: 'report.pdf', data: bytes.toString('base64') });
    const fallback = await prepareFileAttachments('session', [upload('report.pdf', bytes)]);
    expect(fallback.attachments[0]).toMatchObject({ delivery: 'text', notice: expect.stringContaining('not native PDF') });
  });
  it('keeps malformed/image-only PDFs with explicit fallback notices', async () => {
    const malformed = await prepareFileAttachments('session', [upload('bad.pdf', 'not a PDF')]);
    expect(malformed.attachments[0].notice).toContain('Could not extract');
    expect((await extractPdfText(pdf(''))).notice).toContain('No readable PDF text');
    expect(await readPdfAttachment('session', malformed.attachments[0].id)).toBeUndefined();
  });
  it('isolates duplicate/path-like/reserved names and rejects traversal or escaping symlinks', async () => {
    const result = await prepareFileAttachments('session', [upload('../../note.txt', 'one'), upload('../../note.txt', 'two'), upload('.sylph-metadata', 'three')]);
    const first = await readStoredAttachment('session', result.attachments[0].id);
    const second = await readStoredAttachment('session', result.attachments[1].id);
    expect(first.absolutePath).not.toBe(second.absolutePath);
    expect(fs.readFileSync(first.absolutePath, 'utf8')).toBe('one');
    expect(fs.readFileSync(second.absolutePath, 'utf8')).toBe('two');
    expect(fs.readFileSync((await readStoredAttachment('session', result.attachments[2].id)).absolutePath, 'utf8')).toBe('three');
    await expect(readStoredAttachment('session', '../outside')).rejects.toThrow(/Invalid attachment id/);
    await expect(readStoredAttachment('../outside', result.attachments[0].id)).rejects.toThrow(/Invalid session id/);
    fs.unlinkSync(first.absolutePath);
    fs.symlinkSync(second.absolutePath, first.absolutePath);
    await expect(readStoredAttachment('session', result.attachments[0].id)).rejects.toThrow(/Invalid attachment file/);
    await expect(readStoredAttachment('other-session', result.attachments[1].id)).rejects.toThrow(/no longer available/);
    await removeStoredAttachments('session', result.attachments);
    expect(fs.existsSync(path.dirname(second.absolutePath))).toBe(false);
  });
});

it('does not assume Codex, text-only models, or arbitrary compatible servers support native PDFs', () => {
  expect(supportsNativePdf({ api: 'openai-codex-responses', provider: 'openai-codex', input: ['image'] })).toBe(false);
  expect(supportsNativePdf({ api: 'openai-responses', provider: 'custom', input: ['image'] })).toBe(false);
  expect(supportsNativePdf({ api: 'openai-responses', provider: 'openai', input: ['text'] })).toBe(false);
  expect(supportsNativePdf({ api: 'google-generative-ai', provider: 'google', id: 'gemini-3-pro', input: ['image'] })).toBe(true);
});
