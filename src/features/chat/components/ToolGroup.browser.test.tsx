import { createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
import { render } from 'solid-js/web';
import { page, userEvent } from 'vitest/browser';
import { afterEach, expect, it } from 'vitest';
import type { ChatMessage, ToolCall } from '../../../types';
import ToolGroup from '../ToolGroup';
import MessageTimeline from './MessageTimeline';
import ThinkingSection from '../ThinkingSection';
import ToolExecution from '../ToolExecution';

let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); document.body.innerHTML = ''; });

it('keeps manually expanded calls open and updates the failure count when work finishes', async () => {
  const [tools, setTools] = createSignal<ToolCall[]>([{ name: 'read', status: 'running' }]);
  const host = document.createElement('div');
  document.body.append(host);
  dispose = render(() => <ToolGroup items={tools().map((tool, index) => ({ id: `tool:${index}`, kind: 'tool' as const, tool }))} />, host);
  const working = page.getByRole('button', { name: 'Working 1 tool call' });
  await expect.element(working).toHaveAttribute('aria-expanded', 'false');
  await userEvent.click(working);
  await expect.element(page.getByText('read', { exact: true })).toBeInTheDocument();
  setTools([{ name: 'read', status: 'success' }, { name: 'bash', status: 'error' }]);
  const worked = page.getByRole('button', { name: 'Worked 2 tool calls 1 failed' });
  await expect.element(worked).toHaveAttribute('aria-expanded', 'true');
  await expect.element(page.getByText('bash', { exact: true })).toBeInTheDocument();
});

it('groups across messages without resetting disclosure and splits at commentary', async () => {
  const first: ChatMessage = { id: 'a', role: 'assistant', content: 'Checking', tools: [{ name: 'read', status: 'success' }] };
  const [messages, setMessages] = createSignal<ChatMessage[]>([first]);
  const host = document.createElement('div');
  document.body.append(host);
  dispose = render(() => <MessageTimeline messages={messages()} processing={false}
    onScroll={() => {}} onImageClick={() => {}} turnChipFor={() => null}
    onOpenTurn={() => {}} areaRef={() => {}} endRef={() => {}} />, host);
  await userEvent.click(page.getByRole('button', { name: 'Worked 1 tool call' }));
  setMessages([first, { id: 'b', role: 'assistant', content: '', tools: [{ name: 'bash', status: 'running' }] }]);
  await expect.element(page.getByRole('button', { name: 'Working 2 tool calls' })).toHaveAttribute('aria-expanded', 'true');
  await expect.element(page.getByText('Checking', { exact: true })).toBeInTheDocument();
  setMessages(current => [...current, { id: 'c', role: 'assistant', content: 'Next step', tools: [{ name: 'write', status: 'success' }] }]);
  await expect.element(page.getByRole('button', { name: 'Worked 1 tool call' })).toBeInTheDocument();
  await expect.element(page.getByRole('button', { name: 'Working 2 tool calls' })).toBeInTheDocument();
});

it('keeps a lone thought outside work, then groups sequential thoughts and tools in order', async () => {
  const first: ChatMessage = { id: 'thought-a', role: 'assistant', content: '', thinking: 'First reasoning' };
  const [messages, setMessages] = createSignal<ChatMessage[]>([first]);
  const host = document.createElement('div');
  document.body.append(host);
  dispose = render(() => <MessageTimeline messages={messages()} processing={false}
    onScroll={() => {}} onImageClick={() => {}} turnChipFor={() => null}
    onOpenTurn={() => {}} areaRef={() => {}} endRef={() => {}} />, host);
  await expect.element(page.getByText('Thought', { exact: true })).toBeInTheDocument();
  expect(host.querySelector('.tool-group')).toBeNull();
  setMessages([first,
    { id: 'call', role: 'assistant', content: '', tools: [{ name: 'read', status: 'success' }] },
    { id: 'thought-b', role: 'assistant', content: '', thinking: 'More reasoning', isThinking: true },
  ]);
  const working = page.getByRole('button', { name: 'Working 1 tool call · 2 thoughts' });
  await userEvent.click(working);
  expect(Array.from(host.querySelector('.tool-group-details')!.children).map(node => node.className))
    .toEqual(['thinking-block ', 'tool-execution', 'thinking-block active']);
  setMessages(current => [...current.slice(0, 2), { ...current[2], isThinking: false, content: 'Answer' }]);
  await expect.element(page.getByRole('button', { name: 'Worked 1 tool call · 2 thoughts' })).toHaveAttribute('aria-expanded', 'true');
  await expect.element(page.getByText('Answer', { exact: true })).toBeInTheDocument();
});

function mountTimeline(messages: () => ChatMessage[]) {
  const host = document.createElement('div');
  document.body.append(host);
  dispose = render(() => <MessageTimeline messages={messages()} processing={false}
    onScroll={() => {}} onImageClick={() => {}} turnChipFor={() => null}
    onOpenTurn={() => {}} areaRef={() => {}} endRef={() => {}} />, host);
  return host;
}

it('keeps individual tool output expanded when an unrelated answer streams', async () => {
  const [messages, setMessages] = createStore<ChatMessage[]>([
    { id: 'tools', role: 'assistant', content: '', tools: [
      { id: 'bash-call', name: 'bash', args: { command: 'echo hello' }, status: 'success', output: 'hello' },
    ] },
    { id: 'answer', role: 'assistant', content: 'Answer', isStreaming: true },
  ]);
  const host = mountTimeline(() => messages);
  await userEvent.click(page.getByRole('button', { name: 'Worked 1 tool call' }));
  (host.querySelector('.tool-header') as HTMLElement).click();
  const output = host.querySelector('.tool-call');
  expect(output).not.toBeNull();

  setMessages(1, 'content', 'Answer with more text');
  await expect.element(page.getByText('Answer with more text', { exact: true })).toBeInTheDocument();
  expect(host.querySelector('.tool-call')).toBe(output);
});

it('preserves tool disclosure across immutable replacements and renders the latest tool data', async () => {
  const first: ChatMessage = { id: 'tools', role: 'assistant', content: '', tools: [
    { id: 'bash-call', name: 'bash', args: { command: 'echo hello' }, status: 'running', output: 'hello' },
  ] };
  const [messages, setMessages] = createSignal<ChatMessage[]>([first]);
  const host = mountTimeline(messages);
  await userEvent.click(page.getByRole('button', { name: 'Working 1 tool call' }));
  const output = host.querySelector('.tool-call');
  expect(output).not.toBeNull();

  setMessages([{ ...first, tools: [{ ...first.tools![0], args: { command: 'echo updated' }, output: 'hello again' }] }]);
  await expect.element(page.getByText('hello again', { exact: true })).toBeInTheDocument();
  expect(host.querySelector('.tool-call')).toBe(output);
  expect(host.querySelector('.tool-summary')?.textContent).toBe('echo updated');
  expect(host.querySelector('.tool-call')?.textContent).toContain('echo updated');
});

it('leaves finished markdown DOM untouched while another message streams', async () => {
  const [messages, setMessages] = createStore<ChatMessage[]>([
    { id: 'finished', role: 'assistant', content: '**Finished answer**' },
    { id: 'streaming', role: 'assistant', content: 'Streaming', isStreaming: true },
  ]);
  const host = mountTimeline(() => messages);
  const finished = host.querySelector('strong');
  expect(finished).not.toBeNull();

  setMessages(1, 'content', 'Streaming more');
  await expect.element(page.getByText('Streaming more', { exact: true })).toBeInTheDocument();
  expect(host.querySelector('strong')).toBe(finished);
  expect(host.querySelector('.thinking-indicator')).not.toBeNull();

  setMessages(1, 'isStreaming', false);
  await expect.poll(() => host.querySelector('.thinking-indicator')).toBeNull();
  expect(host.querySelector('strong')).toBe(finished);
});

it('keeps the work group open between sequential tool calls and after completion', async () => {
  const [messages, setMessages] = createStore<ChatMessage[]>([
    { id: 'work', role: 'assistant', content: '', tools: [
      { id: 'first', name: 'read', status: 'running', output: 'first output' },
    ] },
  ]);
  mountTimeline(() => messages);
  await userEvent.click(page.getByRole('button', { name: 'Working 1 tool call' }));
  setMessages(0, 'tools', 0, 'status', 'success');
  await expect.element(page.getByRole('button', { name: 'Worked 1 tool call' })).toHaveAttribute('aria-expanded', 'true');
  setMessages(0, 'tools', 1, { id: 'second', name: 'bash', status: 'running', output: 'second output' });
  await expect.element(page.getByRole('button', { name: 'Working 2 tool calls' })).toHaveAttribute('aria-expanded', 'true');
  setMessages(0, 'tools', 1, 'status', 'success');
  const worked = page.getByRole('button', { name: 'Worked 2 tool calls' });
  await expect.element(worked).toHaveAttribute('aria-expanded', 'true');
  await userEvent.click(worked);
  await expect.element(worked).toHaveAttribute('aria-expanded', 'false');
  setMessages(0, 'tools', 2, { id: 'third', name: 'read', status: 'running' });
  await expect.element(page.getByRole('button', { name: 'Working 3 tool calls' })).toHaveAttribute('aria-expanded', 'false');
});

it('keeps manually opened nested tool output visible when that tool completes', async () => {
  const [messages, setMessages] = createStore<ChatMessage[]>([
    { id: 'work', role: 'assistant', content: '', tools: [
      { id: 'first', name: 'read', status: 'running', output: 'manual output' },
      { id: 'second', name: 'bash', status: 'running' },
    ] },
  ]);
  const host = mountTimeline(() => messages);
  await userEvent.click(page.getByRole('button', { name: 'Working 2 tool calls' }));
  const header = host.querySelector('.tool-header') as HTMLElement;
  header.click(); // Close the initially automatic disclosure.
  header.click(); // Explicitly reopen it.
  await expect.element(page.getByText('manual output', { exact: true })).toBeInTheDocument();
  setMessages(0, 'tools', 0, 'status', 'success');
  await expect.element(page.getByText('manual output', { exact: true })).toBeInTheDocument();
});

it('preserves manually opened thinking when reasoning finishes', async () => {
  const [active, setActive] = createSignal(true);
  const host = document.createElement('div');
  document.body.append(host);
  dispose = render(() => <ThinkingSection text="Reasoning to keep reading" active={active()} />, host);
  const header = host.querySelector('.thinking-summary') as HTMLElement;
  header.click();
  header.click();
  setActive(false);
  await expect.element(page.getByText('Reasoning to keep reading', { exact: true })).toBeInTheDocument();
  header.click();
  await expect.element(page.getByText('Reasoning to keep reading', { exact: true })).not.toBeInTheDocument();
});

it('still auto-collapses untouched tool details and reasoning on completion', async () => {
  const [running, setRunning] = createSignal(true);
  const host = document.createElement('div');
  document.body.append(host);
  dispose = render(() => <>
    <ToolExecution tool={{ id: 'untouched', name: 'test', status: running() ? 'running' : 'success', output: 'Automatic output' }} />
    <ThinkingSection text="Automatic reasoning" active={running()} />
  </>, host);
  await expect.element(page.getByText('Automatic output', { exact: true })).toBeInTheDocument();
  await expect.element(page.getByText('Automatic reasoning', { exact: true })).toBeInTheDocument();
  setRunning(false);
  await expect.element(page.getByText('Automatic output', { exact: true })).not.toBeInTheDocument();
  await expect.element(page.getByText('Automatic reasoning', { exact: true })).not.toBeInTheDocument();
});
