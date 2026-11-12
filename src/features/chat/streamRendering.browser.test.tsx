import { createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
import { render } from 'solid-js/web';
import { afterEach, expect, it, vi } from 'vitest';
import type { ChatMessage } from '../../types';
import { createStreamPresentation } from './createStreamPresentation';
import { applyAgentEvent } from '../../lib/chatEvents';
import MessageBubble from './MessageBubble';
import ThinkingSection from './ThinkingSection';
import { highlightMarkdownCodeBlocks } from '../../lib/codeHighlight';
import { renderMarkdown } from '../../lib/markdown';

vi.mock('../../lib/codeHighlight', async original => ({
  ...await original<typeof import('../../lib/codeHighlight')>(),
  highlightMarkdownCodeBlocks: vi.fn(),
}));
vi.mock('../../lib/markdown', async original => ({
  ...await original<typeof import('../../lib/markdown')>(),
  renderMarkdown: vi.fn((await original<typeof import('../../lib/markdown')>()).renderMarkdown),
}));

let dispose: (() => void) | undefined;
let cancel: (() => void) | undefined;
afterEach(() => {
  cancel?.(); cancel = undefined;
  dispose?.(); dispose = undefined;
  document.body.innerHTML = '';
  vi.clearAllMocks();
  vi.useRealTimers();
});
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

it('coalesces streamed Markdown renders and highlights only after the final flush', async () => {
  const [messages, setMessages] = createStore<ChatMessage[]>([
    { id: 'a', role: 'assistant', content: '', rawContent: '', isStreaming: true },
  ]);
  const host = document.createElement('div'); document.body.append(host);
  dispose = render(() => <MessageBubble msg={messages[0]} onImageClick={() => {}} />, host);
  await tick();
  vi.clearAllMocks();
  vi.useFakeTimers();
  const stream = createStreamPresentation(event => applyAgentEvent(messages, setMessages, event, { setProcessing: () => {} }));
  cancel = stream.cancel;
  const chunk = (delta: string) => stream.push({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta } });
  chunk('```js\n');
  for (let i = 0; i < 100; i++) chunk('const value = 1;\n');
  expect(renderMarkdown).not.toHaveBeenCalled();
  vi.advanceTimersByTime(75);
  expect(renderMarkdown).toHaveBeenCalledTimes(1);
  expect(highlightMarkdownCodeBlocks).not.toHaveBeenCalled();
  expect(host.querySelector('code')?.textContent).toContain('const value = 1;');
  chunk('```\n\n**Complete**');
  stream.push({ type: 'message_end', message: { role: 'assistant' } });
  expect(host.querySelector('strong')?.textContent).toBe('Complete');
  expect(messages[0].isStreaming).toBe(false);
  expect(renderMarkdown).toHaveBeenCalledTimes(2);
  expect(highlightMarkdownCodeBlocks).toHaveBeenCalledTimes(1);
});

it('does not parse closed thinking, skips live highlighting, and renders final text on reopen', async () => {
  const [text, setText] = createSignal('```js\nconst n = 1;\n```');
  const [active, setActive] = createSignal(true);
  const host = document.createElement('div'); document.body.append(host);
  dispose = render(() => <ThinkingSection text={text()} active={active()} />, host);
  await tick();
  expect(highlightMarkdownCodeBlocks).not.toHaveBeenCalled();
  host.querySelector<HTMLElement>('.thinking-summary')!.click();
  vi.clearAllMocks();
  setText('```js\nconst n = 2;\n```');
  expect(renderMarkdown).not.toHaveBeenCalled();
  expect(highlightMarkdownCodeBlocks).not.toHaveBeenCalled();
  setActive(false);
  host.querySelector<HTMLElement>('.thinking-summary')!.click();
  expect(host.querySelector('code')?.textContent).toContain('const n = 2;');
  expect(renderMarkdown).toHaveBeenCalledTimes(1);
  expect(highlightMarkdownCodeBlocks).toHaveBeenCalledTimes(1);
});
