import { createRoot, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { readFile } from '../../lib/attachments';
import { createAttachments } from './createAttachments';
import Composer, { type ComposerApi } from './Composer';
import MessageBubble from '../chat/MessageBubble';
import type { Attachment } from '../../types';

let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); document.body.innerHTML = ''; });
function controller() {
  return createRoot((cleanup) => { dispose = cleanup; return createAttachments(); });
}
function mount(component: () => any) {
  const host = document.createElement('div');
  document.body.append(host);
  dispose = render(component, host);
}

describe('reading attachments', () => {
  it('reads PDFs with no MIME type, arbitrary binaries, empty files, and image previews', async () => {
    const pdf = await readFile(new File(['%PDF-'], 'report.PDF'));
    expect(pdf).toMatchObject({ kind: 'file', mimeType: 'application/pdf', data: btoa('%PDF-'), size: 5 });
    expect(pdf.previewUrl).toBeUndefined();
    const binary = await readFile(new File([new Uint8Array([0, 255, 1])], 'data.bin'));
    expect(binary.data).toBe('AP8B');
    expect((await readFile(new File([], 'empty.txt'))).data).toBe('');
    const image = await readFile(new File(['png'], 'shot.png', { type: 'image/png' }));
    expect(image).toMatchObject({ kind: 'image', data: btoa('png'), previewUrl: `data:image/png;base64,${btoa('png')}` });
  });
  it('reports rejected files without losing valid attachments', async () => {
    const state = controller();
    const huge = new File([], 'huge.pdf');
    Object.defineProperty(huge, 'size', { value: 10 * 1024 * 1024 + 1 });
    await state.addFiles([huge, new File(['valid'], 'report.pdf')]);
    expect(state.attachments().map((file) => file.name)).toEqual(['report.pdf']);
    expect(state.error()).toContain('10 MB');
    expect(state.isReading()).toBe(false);
  });
  it('serializes concurrent batches without exceeding the attachment count', async () => {
    const state = controller();
    await Promise.all([
      state.addFiles(Array.from({ length: 15 }, (_, index) => new File([], `first-${index}.txt`))),
      state.addFiles(Array.from({ length: 15 }, (_, index) => new File([], `second-${index}.txt`))),
    ]);
    expect(state.attachments()).toHaveLength(20);
    expect(state.error()).toContain('maximum 20');
    expect(state.isReading()).toBe(false);
  });
  it('enforces total-size/count limits and resets pending reads on a session switch', async () => {
    const state = controller();
    await state.addFiles(Array.from({ length: 21 }, (_, index) => new File([], `${index}.txt`)));
    expect(state.attachments()).toHaveLength(20);
    expect(state.error()).toContain('maximum 20');
    state.reset();
    const first = new File(['small'], 'first.bin');
    const second = new File(['small'], 'second.bin');
    Object.defineProperty(first, 'size', { value: 9 * 1024 * 1024 });
    Object.defineProperty(second, 'size', { value: 9 * 1024 * 1024 });
    await state.addFiles([first, second]);
    expect(state.attachments()).toHaveLength(1);
    expect(state.error()).toContain('16 MB');
    const reading = state.addFiles([new File(['old session'], 'old.txt')]);
    expect(state.isReading()).toBe(true);
    state.reset();
    await reading;
    expect(state.attachments()).toEqual([]);
    expect(state.isReading()).toBe(false);
  });
});

it('attaches via the picker, paste, and drop, removes chips, and submits file-only messages', async () => {
  let api!: ComposerApi;
  let submitted: Attachment[] = [];
  mount(() => <Composer isConnected isProcessing={false} disabled={false} commands={[]}
    draftKey="files" draftText="" onDraftChange={() => {}} models={[]} selectedModel="" onSelectModel={() => {}}
    thinkingLevels={[]} selectedThinkingLevel="off" onSelectThinkingLevel={() => {}} permissionMode="safe" onSelectPermissionMode={() => {}}
    reviewComments={[]} onRemoveReviewComment={() => {}} onSubmit={(_text, files) => { submitted = files; }} onStop={() => {}} api={(value) => { api = value; }} />);
  const fileInput = document.querySelector<HTMLInputElement>('input[type=file]')!;
  expect(fileInput.hasAttribute('accept')).toBe(false);
  const picker = new DataTransfer();
  picker.items.add(new File(['%PDF-'], 'picked.pdf', { type: 'application/pdf' }));
  fileInput.files = picker.files;
  fileInput.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.element(page.getByText('picked.pdf', { exact: true })).toBeInTheDocument();

  const paste = new DataTransfer();
  paste.items.add(new File(['pasted'], 'paste.txt', { type: 'text/plain' }));
  document.querySelector('textarea')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: paste, bubbles: true, cancelable: true }));
  await expect.element(page.getByText('paste.txt', { exact: true })).toBeInTheDocument();
  const drop = new DataTransfer();
  drop.items.add(new File(['binary'], 'archive.zip'));
  document.querySelector('.input-area')!.dispatchEvent(new DragEvent('drop', { dataTransfer: drop, bubbles: true, cancelable: true }));
  await expect.element(page.getByText('archive.zip', { exact: true })).toBeInTheDocument();
  await userEvent.click(page.getByRole('button', { name: 'Remove paste.txt' }));
  await expect.element(page.getByText('paste.txt', { exact: true })).not.toBeInTheDocument();
  document.querySelector<HTMLTextAreaElement>('.input-field')!.focus();
  await userEvent.click(page.getByRole('button', { name: 'Send message' }));
  expect(submitted.map((file) => file.name)).toEqual(['picked.pdf', 'archive.zip']);
  await expect.element(page.getByText('picked.pdf', { exact: true })).not.toBeInTheDocument();
  const huge = new File([], 'huge.pdf');
  Object.defineProperty(huge, 'size', { value: 10 * 1024 * 1024 + 1 });
  await api.addFiles([huge]);
  await expect.element(page.getByRole('alert')).toHaveTextContent('huge.pdf exceeds the 10 MB');
});

it('renders downloadable PDF/file chips and explicitly identifies native versus fallback input', async () => {
  mount(() => <MessageBubble msg={{ id: 'user', role: 'user', content: '', files: [
    { id: '11111111-1111-1111-1111-111111111111', name: 'native.pdf', mimeType: 'application/pdf', size: 1024, delivery: 'native-pdf', url: '/api/sessions/session/attachments/11111111-1111-1111-1111-111111111111' },
    { id: '22222222-2222-2222-2222-222222222222', name: 'fallback.pdf', mimeType: 'application/pdf', size: 3, delivery: 'text', notice: 'This model uses extracted PDF text, not native PDF input.' },
  ] }} onImageClick={() => {}} />);
  const link = page.getByRole('link', { name: /native.pdf/ });
  await expect.element(link).toHaveAttribute('download', 'native.pdf');
  await expect.element(link).toHaveTextContent('Native PDF');
  await expect.element(page.getByText('3 B · PDF text fallback')).toBeInTheDocument();
  await expect.element(page.getByText('This model uses extracted PDF text, not native PDF input.')).toBeInTheDocument();
});

it('keeps attachment drafts and pending reads scoped to their originating session', async () => {
  const [key, setKey] = createSignal('attachment-alpha');
  const state = createRoot(cleanup => { dispose = cleanup; return createAttachments(key); });
  const reading = state.addFiles([new File(['alpha'], 'alpha.txt')]);
  setKey('attachment-beta');
  expect(state.attachments()).toEqual([]);
  await state.addFiles([new File(['beta'], 'beta.txt')]);
  await reading;
  expect(state.attachments().map(file => file.name)).toEqual(['beta.txt']);
  setKey('attachment-alpha');
  expect(state.attachments().map(file => file.name)).toEqual(['alpha.txt']);
  state.reset();
  setKey('attachment-beta');
  state.reset();
});

it('restores text and attachment chips when switching composer drafts', async () => {
  const [key, setKey] = createSignal('composer-alpha');
  const texts = new Map<string, string>([['composer-alpha', 'Alpha draft'], ['composer-beta', 'Beta draft']]);
  let api!: ComposerApi;
  mount(() => <Composer isConnected disabled={false} permissionMode="safe" onSelectPermissionMode={() => {}}
    api={(value: ComposerApi) => { api = value; }} draftKey={key()} draftText={texts.get(key()) ?? ''}
    onDraftChange={text => texts.set(key(), text)} onSubmit={() => {}} isProcessing={false}
    onStop={() => {}} commands={[]} models={[]} selectedModel="" onSelectModel={() => {}}
    selectedThinkingLevel="off" thinkingLevels={[]} onSelectThinkingLevel={() => {}}
    reviewComments={[]} onRemoveReviewComment={() => {}} />);
  await api.addFiles([new File(['alpha'], 'alpha-draft.txt')]);
  setKey('composer-beta');
  await expect.element(page.getByRole('textbox')).toHaveValue('Beta draft');
  await expect.element(page.getByText('alpha-draft.txt', { exact: true })).not.toBeInTheDocument();
  setKey('composer-alpha');
  await expect.element(page.getByRole('textbox')).toHaveValue('Alpha draft');
  await expect.element(page.getByText('alpha-draft.txt', { exact: true })).toBeInTheDocument();
});
