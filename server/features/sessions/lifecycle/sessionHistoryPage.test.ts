import { describe, expect, it } from 'vitest';
import { paginateSessionHistory, sessionHistoryTitle } from './sessionHistoryPage.ts';

const turn = (n: number, text = `Turn ${n}`) => [
  { role: 'user', timestamp: n * 10, content: text },
  { role: 'assistant', timestamp: n * 10 + 1, content: [
    { type: 'thinking', thinking: 'Working' },
    { type: 'toolCall', id: `tool-${n}`, name: 'bash', arguments: { command: 'pwd' } },
  ] },
  { role: 'toolResult', toolCallId: `tool-${n}`, content: [{ type: 'text', text: 'Result' }], isError: false },
  { role: 'assistant', timestamp: n * 10 + 2, content: [{ type: 'text', text: 'Done' }] },
];

describe('turn-based history pages', () => {
  it('does not serialize untouched output and rejects another session’s cursor', () => {
    const messages = [...turn(1), ...turn(2), ...turn(3)];
    Object.defineProperty(messages[2], 'content', { get() { throw new Error('read old payload'); } });
    const recent = paginateSessionHistory(messages, 'a', { maxTurns: 1 });
    expect(recent.page.turnOffset).toBe(2);
    expect(() => paginateSessionHistory(messages, 'b', { before: recent.page.beforeCursor })).toThrow('Session history changed');
  });
  it('retains the original session title even when its first turn is not loaded', () => {
    const messages = [...turn(1, 'Original request\nMore detail'), ...turn(2, 'Later request')];
    expect(sessionHistoryTitle(messages)).toBe('Original request');
    expect(paginateSessionHistory(messages, 's', { maxTurns: 1 }).messages[0].content).toBe('Later request');
  });
  it('returns the latest complete turns and walks backward without gaps or overlaps', () => {
    const messages = Array.from({ length: 24 }, (_, i) => turn(i)).flat();
    let page = paginateSessionHistory(messages, 's');
    expect(page.messages).toHaveLength(40);
    expect(page.page).toMatchObject({ hasMore: true, startIndex: 56, turnOffset: 14 });
    const all = [...page.messages];
    while (page.page.hasMore) {
      page = paginateSessionHistory(messages, 's', { before: page.page.beforeCursor });
      expect(page.messages[0].role).toBe('user');
      all.unshift(...page.messages);
    }
    expect(all.map(message => message.historyIndex)).toEqual(messages.map((_, i) => i));
    expect(new Set(all.map(message => message.id)).size).toBe(messages.length);
  });

  it('uses the payload budget without splitting a large turn or orphaning tool results', () => {
    const messages = [...turn(1, 'x'.repeat(5000)), ...turn(2), ...turn(3)];
    const recent = paginateSessionHistory(messages, 's', { targetBytes: 1000 });
    expect(recent.page.startIndex).toBe(4);
    const older = paginateSessionHistory(messages, 's', { before: recent.page.beforeCursor, targetBytes: 1000 });
    expect(older.messages).toHaveLength(4);
    expect(older.page.hasMore).toBe(false);
    expect(older.messages[0].content).toHaveLength(5000);
  });

  it('always includes the current unfinished turn', () => {
    const messages = [...turn(1), ...turn(2).slice(0, 2)];
    const page = paginateSessionHistory(messages, 's', { maxTurns: 1 });
    expect(page.messages).toHaveLength(2);
    expect(page.messages[1].content[1].id).toBe('tool-2');
  });

  it('keeps cursor and message identities valid when new events append', () => {
    const messages = [...turn(1), ...turn(2), ...turn(3)];
    const first = paginateSessionHistory(messages, 's', { maxTurns: 1 });
    const older = paginateSessionHistory([...messages, ...turn(4)], 's', { before: first.page.beforeCursor });
    expect(older.messages.map(message => message.historyIndex)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const repeated = paginateSessionHistory(messages, 's', { maxTurns: 1 });
    expect(repeated.messages.map(message => message.id)).toEqual(first.messages.map(message => message.id));
  });

  it('rejects malformed cursors and cursors invalidated by branching or compaction', () => {
    const messages = [...turn(1), ...turn(2), ...turn(3)];
    const first = paginateSessionHistory(messages, 's', { maxTurns: 1 });
    expect(() => paginateSessionHistory(messages, 's', { before: 'not-a-cursor' })).toThrow('Session history changed');
    expect(() => paginateSessionHistory([...turn(99), ...messages.slice(4)], 's', { before: first.page.beforeCursor })).toThrow('Session history changed');
    expect(() => paginateSessionHistory(messages.slice(8), 's', { before: first.page.beforeCursor })).toThrow('Session history changed');
  });

  it('handles empty, legacy timestamp-less, and pre-user history', () => {
    expect(paginateSessionHistory([], 's')).toMatchObject({ messages: [], page: { hasMore: false, startIndex: 0, turnOffset: 0 } });
    const messages = [{ role: 'assistant', content: 'Before user' }, ...turn(1)];
    const page = paginateSessionHistory(messages, 's', { maxTurns: 1 });
    const older = paginateSessionHistory(messages, 's', { before: page.page.beforeCursor });
    expect(older.messages[0].id).toBe(paginateSessionHistory(messages, 's').messages[0].id);
    expect(older.page.turnOffset).toBe(0);
  });
});
