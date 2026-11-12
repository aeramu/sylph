import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'solid-js/store';
import { applyAgentEvent } from '../../lib/chatEvents';
import type { ChatMessage } from '../../types';
import { createStreamPresentation, STREAM_PRESENTATION_INTERVAL_MS } from './createStreamPresentation';
import type { SessionScopedEvent } from './createSessionStream';

const delta = (text: string, type = 'text_delta', sessionId = 'a', contentIndex = 0): SessionScopedEvent => ({
  type: 'message_update', sessionId,
  message: { id: 'response', role: 'assistant' },
  assistantMessageEvent: { type, delta: text, contentIndex },
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('stream presentation', () => {
  it('coalesces a continuous stream without starving visual updates or mutating inputs', () => {
    const deliver = vi.fn();
    const stream = createStreamPresentation(deliver);
    const first = delta('Hello');
    stream.push(first);
    vi.advanceTimersByTime(25);
    stream.push(delta(' '));
    vi.advanceTimersByTime(25);
    stream.push({ ...delta('world'), eventSeq: 3 });
    expect(deliver).not.toHaveBeenCalled();
    vi.advanceTimersByTime(25);
    expect(deliver).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      eventSeq: 3, assistantMessageEvent: expect.objectContaining({ delta: 'Hello world' }),
    }));
    expect((first.assistantMessageEvent as { delta: string }).delta).toBe('Hello');
    stream.push(delta('!'));
    vi.advanceTimersByTime(STREAM_PRESENTATION_INTERVAL_MS);
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['message_end', 'agent_end', 'tool_execution_start', 'sylph_ui_request', 'extension_ui_request', 'show_artifact', 'error'])(
    'flushes immediately before %s', type => {
      const deliver = vi.fn();
      const stream = createStreamPresentation(deliver);
      stream.push(delta('final text'));
      const barrier = { type, sessionId: 'a' };
      stream.push(barrier);
      expect(deliver.mock.calls.map(([event]) => event.type)).toEqual(['message_update', type]);
      expect(deliver.mock.calls[0][0].assistantMessageEvent.delta).toBe('final text');
      expect(deliver.mock.calls[1][0]).toBe(barrier);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('does not merge reasoning, content blocks, sessions, or different messages', () => {
    const events = [delta('text'), delta('thought', 'thinking_delta'), delta('other block', 'thinking_delta', 'a', 1),
      delta('other session', 'thinking_delta', 'b', 1),
      { ...delta('other message', 'thinking_delta', 'b', 1), message: { id: 'different', role: 'assistant' } }];
    const delivered: SessionScopedEvent[] = [];
    const stream = createStreamPresentation(event => delivered.push(event));
    events.forEach(stream.push);
    stream.flush();
    expect(delivered).toEqual(events);
  });

  it('cancels pending work on navigation/disposal and permits a fresh stream', () => {
    const deliver = vi.fn();
    const stream = createStreamPresentation(deliver);
    stream.push(delta('old session'));
    stream.cancel();
    vi.runAllTimers();
    expect(deliver).not.toHaveBeenCalled();
    stream.push(delta('new session', 'text_delta', 'b'));
    stream.flush();
    expect(deliver).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sessionId: 'b' }));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reduces normalization/store updates while preserving completed text and reasoning', () => {
    const [messages, setMessages] = createStore<ChatMessage[]>([]);
    const cb = { setProcessing: vi.fn() };
    let updates = 0;
    const stream = createStreamPresentation(event => {
      if (event.type === 'message_update') updates++;
      applyAgentEvent(messages, setMessages, event, cb);
    });
    stream.push({ type: 'message_start', message: { role: 'assistant', id: 'response' } });
    // Split tags across deltas: coalescing must preserve the exact raw stream.
    for (const chunk of ['<thi', 'nk>reason', 'ing</think>', '\nAnswer ', ...Array.from({ length: 100 }, () => 'word ')]) {
      stream.push(delta(chunk));
    }
    stream.push(delta('structured ', 'thinking_delta'));
    stream.push(delta('reasoning', 'thinking_delta'));
    stream.push({ type: 'message_end', message: { role: 'assistant' } });
    expect(updates).toBe(2);
    expect(messages[0].content).toBe('Answer ' + 'word '.repeat(100));
    expect(messages[0].thinking).toBe('structured reasoning');
    expect(messages[0].isStreaming).toBe(false);
    expect(messages[0].isThinking).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
