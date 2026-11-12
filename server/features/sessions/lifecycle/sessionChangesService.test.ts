import { beforeEach, describe, expect, it, vi } from 'vitest';
const history = vi.hoisted(() => ({ messages: [] as Record<string, any>[] }));
vi.mock('./sessionDetailService.ts', () => ({ readSessionHistory: async () => history.messages }));
import { changesInputs } from '../../../../shared/sessionChangesInputs.ts';
const { getSessionChanges, getSessionChangeFile } = await import('./sessionChangesService.ts');

const call = (id: string, name: string, args: Record<string, unknown>) => ({ type: 'toolCall', id, name, arguments: args });
const assistant = (...content: unknown[]) => ({ role: 'assistant', content });
const result = (id: string, text = '', error = false) => ({ role: 'toolResult', toolCallId: id, content: [{ type: 'text', text }], isError: error });
beforeEach(() => { history.messages = []; });

describe('conversation changes API', () => {
  it('calculates session net changes and absolute per-turn totals, with blocks only on demand', async () => {
    history.messages = [
      { role: 'user', content: 'First turn' },
      assistant(call('r', 'read', { path: 'x.txt' })), result('r', 'one\nold'),
      assistant(call('w', 'write', { path: 'x.txt', content: 'one\nnew' })), result('w'),
      { role: 'user', content: 'Revert it' },
      assistant(call('e', 'edit', { path: 'x.txt', edits: [{ oldText: 'new', newText: 'old' }] })), result('e'),
    ];
    const summary = await getSessionChanges('net');
    expect(summary.session).toEqual({ files: [], added: 0, deleted: 0 });
    expect(summary.turns.map(entry => entry.turn)).toEqual([1, 2]);
    expect(summary.turns[0].summary).toEqual({ files: [{ path: 'x.txt', added: 1, deleted: 1 }], added: 1, deleted: 1 });
    expect(JSON.stringify(summary)).not.toContain('oldText');
    expect(JSON.stringify(summary)).not.toContain('one\nold');
    const detail = await getSessionChangeFile('net', 'x.txt', 2, summary.revision);
    expect(detail.file?.blocks[0]).toMatchObject({ oldText: 'one\nnew', newText: 'one\nold' });
    expect((await getSessionChangeFile('net', 'x.txt', undefined, summary.revision)).file).toBeNull();
  });

  it('keeps revisions stable for prose, but invalidates them after successful mutations and branches', async () => {
    history.messages = [{ role: 'user' }, assistant(call('w', 'write', { path: 'f', content: 'a' })), result('w')];
    const first = await getSessionChanges('revision');
    history.messages.push(assistant({ type: 'text', text: 'Still thinking' }));
    expect((await getSessionChanges('revision')).revision).toBe(first.revision);
    history.messages.push(assistant(call('e', 'edit', { path: 'f', oldText: 'a', newText: 'b' })), result('e'));
    const next = await getSessionChanges('revision');
    expect(next.revision).not.toBe(first.revision);
    await expect(getSessionChangeFile('revision', 'f', undefined, first.revision)).rejects.toMatchObject({ status: 409 });
    expect((await getSessionChangeFile('revision', 'f', undefined, next.revision)).file?.blocks[0].newText).toBe('b');
    history.messages = [{ role: 'user' }];
    expect((await getSessionChanges('revision')).session.files).toEqual([]);
  });

  it('ignores failed, unfinished, unrelated, and orphaned tools and omits image data', async () => {
    history.messages = [
      { role: 'user' },
      assistant(call('failed', 'write', { path: 'bad', content: 'x' })), result('failed', '', true),
      assistant(call('running', 'write', { path: 'pending', content: 'x' })),
      assistant(call('shell', 'bash', { command: 'echo private' })), result('shell', 'private shell output'),
      assistant(call('orphan', 'write', { path: 'orphan', content: 'x' })), { role: 'custom' }, result('orphan'),
      assistant(call('read', 'read', { path: 'ok' })),
      { role: 'toolResult', toolCallId: 'read', content: [{ type: 'text', text: 'old' }, { type: 'image', data: 'private image' }] },
      assistant(call('ok', 'write', { path: 'ok', content: 'new' })), result('ok'),
    ];
    const changes = await getSessionChanges('failures');
    expect(changes.session.files).toEqual([{ path: 'ok', added: 1, deleted: 1 }]);
    expect(JSON.stringify(changesInputs(history.messages))).not.toContain('private');
  });

  it('supports legacy edit arguments and incomplete read baselines', async () => {
    history.messages = [{ role: 'user' },
      assistant(call('r', 'read', { path: 'partial', offset: 2 })), result('r', 'partial content'),
      assistant(call('e', 'edit', { path: 'partial', edits: JSON.stringify([{ oldText: 'before', newText: 'after' }]) })), result('e'),
    ];
    const summary = await getSessionChanges('legacy');
    const detail = await getSessionChangeFile('legacy', 'partial', undefined, summary.revision);
    expect(detail.file?.blocks[0]).toMatchObject({ oldText: 'before', newText: 'after', added: 1, deleted: 1 });
  });
});
