import { describe, expect, it } from 'vitest';
import { prepareChatSubmission } from './createChatSubmission';

describe('chat submission', () => {
  it('transports PDFs, arbitrary files, and empty files without embedding binary data into the prompt', () => {
    const result = prepareChatSubmission('', [
      { id: 'pdf', kind: 'file', name: 'report.pdf', mimeType: 'application/pdf', size: 4, data: 'JVBERg==' },
      { id: 'zip', kind: 'file', name: 'data.zip', mimeType: 'application/zip', size: 3, data: 'YWJj' },
      { id: 'empty', kind: 'file', name: 'empty.txt', mimeType: 'text/plain', size: 0, data: '' },
    ]);
    expect(result.files).toEqual([
      { name: 'report.pdf', mimeType: 'application/pdf', size: 4, data: 'JVBERg==' },
      { name: 'data.zip', mimeType: 'application/zip', size: 3, data: 'YWJj' },
      { name: 'empty.txt', mimeType: 'text/plain', size: 0, data: '' },
    ]);
    expect(result.messageFiles?.map((file) => file.name)).toEqual(['report.pdf', 'data.zip', 'empty.txt']);
    expect(result.prompt).toBe('');
    expect(result.images).toBeUndefined();
  });
  it('separates image transport from optimistic previews and inlines text files', () => {
    const result = prepareChatSubmission('Review this', [
      { id: 'image', kind: 'image', name: 'shot.png', mimeType: 'image/png', size: 1, data: 'base64', previewUrl: 'data:image/png;base64,base64' },
      { id: 'file', kind: 'file', name: 'note.md', mimeType: 'text/markdown', size: 1, text: '# Note' },
    ]);
    expect(result.messageImages).toEqual([{ url: 'data:image/png;base64,base64', mimeType: 'image/png' }]);
    expect(result.images).toEqual([{ type: 'image', data: 'base64', mimeType: 'image/png' }]);
    expect(result.prompt).toBe('Review this\n\n<file name="note.md">\n# Note\n</file>');
  });
});
