export interface AttachmentModel {
  api?: string;
  provider?: string;
  id?: string;
  input?: string[];
}

/** Do not assume arbitrary OpenAI-compatible endpoints accept document blocks. */
export function supportsNativePdf(model?: AttachmentModel): boolean {
  if (!model?.input?.includes('image')) return false;
  return (model.api === 'anthropic-messages' && model.provider === 'anthropic')
    || (model.api === 'openai-responses' && model.provider === 'openai')
    || (['google-generative-ai', 'google-vertex'].includes(model.api ?? '')
      && ['google', 'google-vertex'].includes(model.provider ?? '') && /^gemini-/i.test(model.id ?? ''));
}

export function pdfAttachmentMarker(id: string): string {
  return `[[sylph-pdf:${id}]]`;
}
