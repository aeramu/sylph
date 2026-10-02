import { describe, expect, it, vi } from 'vitest';
import { addNativePdfInputs, createFileAttachmentsExtension } from './fileAttachmentsExtension.ts';

const id = '11111111-1111-1111-1111-111111111111';
const marker = `[[sylph-pdf:${id}]]`;
const pdf = { name: 'report.pdf', data: 'JVBERi0=' };
const readPdf = vi.fn(async () => pdf);

const models = {
  anthropic: { api: 'anthropic-messages', provider: 'anthropic', input: ['text', 'image'] },
  openai: { api: 'openai-responses', provider: 'openai', input: ['text', 'image'] },
  google: { api: 'google-generative-ai', provider: 'google', id: 'gemini-3-pro', input: ['text', 'image'] },
};

describe('native PDF provider inputs', () => {
  it('sends the original PDF as an Anthropic document without mutating Pi history', async () => {
    const payload = { messages: [{ role: 'user', content: `Review this ${marker}` }] };
    const result = await addNativePdfInputs(payload, models.anthropic, readPdf);
    expect(result.messages[0].content[0]).toEqual({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdf.data } });
    expect(result.messages[0].content[1].text).toContain('Original PDF supplied');
    expect(payload.messages[0].content).toContain(marker);
  });
  it('sends an OpenAI Responses input_file alongside images and text', async () => {
    const image = { type: 'input_image', image_url: 'data:image/png;base64,abc' };
    const result = await addNativePdfInputs({ input: [{ role: 'user', content: [image, { type: 'input_text', text: marker }] }] }, models.openai, readPdf);
    expect(result.input[0].content).toEqual([image, { type: 'input_file', filename: 'report.pdf', file_data: 'data:application/pdf;base64,JVBERi0=' }, { type: 'input_text', text: 'Original PDF supplied as a native document input.' }]);
  });
  it('sends Gemini inlineData PDF parts, including Vertex Gemini', async () => {
    for (const model of [models.google, { ...models.google, api: 'google-vertex', provider: 'google-vertex' }]) {
      const result = await addNativePdfInputs({ contents: [{ role: 'user', parts: [{ text: marker }] }] }, model, readPdf);
      expect(result.contents[0].parts[0]).toEqual({ inlineData: { mimeType: 'application/pdf', data: pdf.data } });
    }
  });
  it('preserves assistant/tool data and falls back when unsupported or originals are gone', async () => {
    const payload = { messages: [{ role: 'assistant', content: marker }, { role: 'user', content: [{ type: 'tool_result', content: marker }, { type: 'text', text: marker }] }] };
    const missing = vi.fn(async () => { throw new Error('missing'); });
    expect(await addNativePdfInputs(payload, models.anthropic, missing)).toEqual(payload);
    const unsupported = { ...models.openai, api: 'openai-codex-responses', provider: 'openai-codex' };
    const reader = vi.fn();
    expect(await addNativePdfInputs(payload, unsupported, reader)).toBe(payload);
    expect(reader).not.toHaveBeenCalled();
    const result = await addNativePdfInputs(payload, models.anthropic, readPdf);
    expect(result.messages[0]).toBe(payload.messages[0]);
    expect(result.messages[1].content[0]).toEqual({ type: 'tool_result', content: marker });
  });
  it('deduplicates repeated references and preserves cache controls', async () => {
    const reader = vi.fn(async () => pdf);
    const result = await addNativePdfInputs({ messages: [{ role: 'user', content: [{ type: 'text', text: `${marker} ${marker}`, cache_control: { type: 'ephemeral' } }] }] }, models.anthropic, reader);
    expect(reader).toHaveBeenCalledTimes(1);
    expect(result.messages[0].content.filter((part: any) => part.type === 'document')).toHaveLength(1);
    expect(result.messages[0].content.at(-1).cache_control).toEqual({ type: 'ephemeral' });
  });
  it('registers provider-boundary handling on the runtime', () => {
    const on = vi.fn();
    createFileAttachmentsExtension(() => 'session')({ on } as any);
    expect(on).toHaveBeenCalledWith('before_provider_request', expect.any(Function));
  });
});
