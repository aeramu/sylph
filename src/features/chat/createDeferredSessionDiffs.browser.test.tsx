import { createRoot, createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
import { afterEach, expect, it, vi } from 'vitest';
import { computeSessionDiffs } from '../../lib/sessionDiff';
import { mapHistoryToMessages } from '../../lib/messages';
import { createDeferredSessionDiffs } from './createDeferredSessionDiffs';
import type { ChatMessage } from '../../types';

const jobs = vi.hoisted(() => new Set<() => void>());
vi.mock('../../lib/afterPaint', () => ({ afterPaint: (task: () => void) => {
  jobs.add(task);
  return () => jobs.delete(task);
} }));
vi.mock('../../lib/sessionDiff', async (original) => {
  const actual = await original<typeof import('../../lib/sessionDiff')>();
  return { ...actual, computeSessionDiffs: vi.fn(actual.computeSessionDiffs) };
});
let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); jobs.clear(); vi.clearAllMocks(); });
const flush = () => { const pending = [...jobs]; jobs.clear(); pending.forEach(task => task()); };
const history = (): ChatMessage[] => [
  { id: 'user', role: 'user', content: 'Write a file' },
  { id: 'assistant', role: 'assistant', content: 'Writing', tools: [
    { id: 'write', name: 'write', status: 'success', args: { path: 'file.txt', content: 'one\ntwo' } },
  ] },
];

it('does not calculate on history load; publishes real diffs only after deferred work', () => {
  const [messages] = createStore(history());
  const [ready, setReady] = createSignal(false);
  const state = createRoot(cleanup => {
    dispose = cleanup;
    return createDeferredSessionDiffs({ messages, sessionKey: () => 'a', ready });
  });
  expect(computeSessionDiffs).not.toHaveBeenCalled();
  expect(jobs.size).toBe(0);
  setReady(true);
  expect(jobs.size).toBe(1);
  expect(state.diffs().session.files).toEqual([]);
  expect(computeSessionDiffs).not.toHaveBeenCalled();
  flush();
  expect(computeSessionDiffs).toHaveBeenCalledOnce();
  expect(state.diffs().session.files[0]).toMatchObject({ path: 'file.txt', added: 2 });
  expect(state.pending()).toBe(false);
});

it('ignores prose and thinking deltas but updates when a successful mutation changes', () => {
  const [messages, setMessages] = createStore(history());
  const state = createRoot(cleanup => {
    dispose = cleanup;
    return createDeferredSessionDiffs({ messages, sessionKey: () => 'a', ready: () => true });
  });
  flush();
  setMessages(1, 'content', 'Writing more');
  setMessages(1, 'thinking', 'Reasoning');
  expect(jobs.size).toBe(0);
  expect(computeSessionDiffs).toHaveBeenCalledOnce();
  setMessages(1, 'tools', 0, 'args', 'content', 'one\ntwo\nthree');
  expect(jobs.size).toBe(1);
  flush();
  expect(state.diffs().session.files[0].added).toBe(3);
});

it('cancels obsolete work and never shows another session\'s diff', () => {
  const [messages, setMessages] = createStore(history());
  const [key, setKey] = createSignal('a');
  const state = createRoot(cleanup => {
    dispose = cleanup;
    return createDeferredSessionDiffs({ messages, sessionKey: key, ready: () => true });
  });
  setKey('b');
  setMessages([{ id: 'b', role: 'user', content: 'No changes' }]);
  expect(jobs.size).toBe(1);
  flush();
  expect(state.diffs().session.files).toEqual([]);
  expect(computeSessionDiffs).toHaveBeenCalledOnce();
  setMessages(history());
  dispose!();
  expect(jobs.size).toBe(0);
});

it('uses older diff inputs for full-session summaries and absolute visible turn numbers', async () => {
  const prefix: ChatMessage[] = [
    { id: 'u1', role: 'user', content: '' },
    { id: 'a1', role: 'assistant', content: '', tools: [
      { id: 'r1', name: 'read', status: 'success', output: 'old', args: { path: 'x.txt' } },
    ] },
  ];
  const visible: ChatMessage[] = [
    { id: 'u2', role: 'user', content: '' },
    { id: 'a2', role: 'assistant', content: '', tools: [
      { id: 'w2', name: 'write', status: 'success', args: { path: 'x.txt', content: 'new' } },
    ] },
  ];
  const diffs = createRoot(rootDispose => {
    dispose = rootDispose;
    return createDeferredSessionDiffs({ messages: visible, sessionKey: () => 'paged', ready: () => true, prefix: () => prefix });
  });
  flush();
  expect(diffs.pending()).toBe(false);
  expect(diffs.diffs().turnOf).toEqual([2, 2]);
  expect(diffs.diffs().session.files[0]).toMatchObject({ path: 'x.txt', added: 1, deleted: 1 });
  expect([...diffs.diffs().turns.keys()]).toEqual([2]);
});

it('replays reads and writes across a page boundary exactly like a full transcript', () => {
  const raw = [
    { role: 'user', id: 'old-u', content: 'Read it' },
    { role: 'assistant', id: 'old-a', content: [{ type: 'toolCall', id: 'r', name: 'read', arguments: { path: 'f' } }] },
    { role: 'toolResult', toolCallId: 'r', content: [{ type: 'text', text: 'one\nold' }] },
    { role: 'user', id: 'new-u', content: 'Write it' },
    { role: 'assistant', id: 'new-a', content: [{ type: 'toolCall', id: 'w', name: 'write', arguments: { path: 'f', content: 'one\nnew' } }] },
    { role: 'toolResult', toolCallId: 'w', content: 'Wrote it' },
  ];
  const prefix = mapHistoryToMessages(raw.slice(0, 3));
  const visible = mapHistoryToMessages(raw.slice(3));
  const state = createRoot(cleanup => {
    dispose = cleanup;
    return createDeferredSessionDiffs({ messages: visible, prefix: () => prefix, sessionKey: () => 'replay', ready: () => true });
  });
  flush();
  const full = computeSessionDiffs(mapHistoryToMessages(raw));
  expect(state.diffs().session).toEqual(full.session);
  expect(state.diffs().turns).toEqual(full.turns);
  expect(state.diffs().turnOf).toEqual([2, 2]);
  expect(state.diffs().session).toMatchObject({ added: 1, deleted: 1 });
});
