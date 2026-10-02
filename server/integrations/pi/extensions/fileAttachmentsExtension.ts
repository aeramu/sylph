import type { ExtensionFactory } from '@earendil-works/pi-coding-agent';
import { readPdfAttachment } from '../../../features/attachments/attachmentStore.ts';
import { supportsNativePdf, type AttachmentModel } from '../../../features/attachments/pdfSupport.ts';

const MARKER_PATTERN = /\[\[sylph-pdf:([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\]\]/g;
type PdfReader = (id: string) => Promise<{ name: string; data: string } | undefined>;

/** Translate durable PDF references only at the provider boundary; Pi history stays provider-neutral. */
export async function addNativePdfInputs(payload: any, model: AttachmentModel | undefined, readPdf: PdfReader): Promise<any> {
  if (!supportsNativePdf(model) || !payload || typeof payload !== 'object') return payload;
  const google = model?.api === 'google-generative-ai' || model?.api === 'google-vertex';
  const openai = model?.api === 'openai-responses';
  const messagesKey = google ? 'contents' : openai ? 'input' : 'messages';
  const contentKey = google ? 'parts' : 'content';
  if (!Array.isArray(payload[messagesKey])) return payload;
  const pdfs = new Map<string, ReturnType<PdfReader>>();
  const load = (id: string) => {
    if (!pdfs.has(id)) pdfs.set(id, readPdf(id).catch(() => undefined));
    return pdfs.get(id)!;
  };
  const messages = await Promise.all(payload[messagesKey].map(async (message: any) => {
    if (message?.role !== 'user') return message;
    const original = message[contentKey];
    const parts = typeof original === 'string' ? [{ type: openai ? 'input_text' : 'text', text: original }] : original;
    if (!Array.isArray(parts)) return message;
    let changed = false;
    const sent = new Set<string>();
    const nextParts: any[] = [];
    for (const part of parts) {
      if (typeof part?.text !== 'string' || (!google && part.type !== (openai ? 'input_text' : 'text'))) { nextParts.push(part); continue; }
      let text = part.text;
      for (const match of part.text.matchAll(MARKER_PATTERN)) {
        const id = match[1];
        const pdf = await load(id);
        if (!pdf) continue; // Original missing: leave the persisted text fallback intact.
        changed = true;
        text = text.replace(match[0], 'Original PDF supplied as a native document input.');
        if (sent.has(id)) continue;
        sent.add(id);
        nextParts.push(google
          ? { inlineData: { mimeType: 'application/pdf', data: pdf.data } }
          : openai
            ? { type: 'input_file', filename: pdf.name, file_data: `data:application/pdf;base64,${pdf.data}` }
            : { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdf.data } });
      }
      nextParts.push({ ...part, text });
    }
    return changed ? { ...message, [contentKey]: nextParts } : message;
  }));
  return { ...payload, [messagesKey]: messages };
}

export function createFileAttachmentsExtension(sessionId: () => string): ExtensionFactory {
  return (pi) => {
    pi.on('before_provider_request', async (event, context) =>
      addNativePdfInputs(event.payload, context.model, (id) => readPdfAttachment(sessionId(), id)));
  };
}
