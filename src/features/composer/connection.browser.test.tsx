import { createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import Composer, { type ComposerApi } from './Composer';
import type { Attachment } from '../../types';

let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); document.body.innerHTML = ''; });

it.each([false, true])('keeps drafts editable offline and blocks sending until reconnection (processing=%s)', async (processing) => {
  const [connected, setConnected] = createSignal(false);
  const [disabled, setDisabled] = createSignal(false);
  let api!: ComposerApi;
  const submitted: Array<{ text: string; files: Attachment[] }> = [];
  let savedDraft = '';
  const host = document.createElement('div');
  document.body.append(host);
  dispose = render(() => <Composer
    isConnected={connected()} isProcessing={processing} disabled={disabled()}
    commands={[]} draftKey={`offline-${processing}`} draftText=""
    onDraftChange={text => { savedDraft = text; }}
    models={[]} selectedModel="" onSelectModel={() => {}}
    thinkingLevels={[]} selectedThinkingLevel="off" onSelectThinkingLevel={() => {}}
    permissionMode="safe" onSelectPermissionMode={() => {}}
    reviewComments={[]} onRemoveReviewComment={() => {}} onStop={() => {}}
    onSubmit={(text, files) => { submitted.push({ text, files }); }}
    api={value => { api = value; }}
  />, host);

  const textarea = page.getByRole('textbox');
  await expect.element(textarea).toBeEnabled();
  await expect.element(page.getByRole('button', { name: 'Add attachments' })).toBeEnabled();
  await userEvent.fill(textarea, 'Draft while disconnected');
  await api.addFiles([new File(['notes'], 'offline-notes.txt', { type: 'text/plain' })]);
  await expect.element(page.getByText('offline-notes.txt', { exact: true })).toBeInTheDocument();

  const send = page.getByRole('button', { name: processing ? 'Steer the agent' : 'Send message', exact: true });
  await expect.element(send).toBeDisabled();
  await expect.element(send).toHaveAttribute('title', 'Disconnected — reconnect to send');
  (host.querySelector('.send-button') as HTMLButtonElement).click();
  await userEvent.type(textarea, '{Enter}');
  expect(submitted).toEqual([]);
  expect(savedDraft).toBe('Draft while disconnected');
  await expect.element(textarea).toHaveValue('Draft while disconnected');
  await expect.element(page.getByText('offline-notes.txt', { exact: true })).toBeInTheDocument();

  // Other locks (loading history, permission prompts, etc.) still apply.
  setDisabled(true);
  await expect.element(textarea).toBeDisabled();
  setDisabled(false);
  setConnected(true);
  await expect.element(send).toBeEnabled();
  expect(submitted).toEqual([]); // Reconnection never auto-sends a draft.
  await userEvent.type(textarea, '{Enter}');
  expect(submitted).toHaveLength(1);
  expect(submitted[0].text).toBe('Draft while disconnected');
  expect(submitted[0].files.map(file => file.name)).toEqual(['offline-notes.txt']);
  await expect.element(textarea).toHaveValue('');
  await expect.element(page.getByText('offline-notes.txt', { exact: true })).not.toBeInTheDocument();
});
