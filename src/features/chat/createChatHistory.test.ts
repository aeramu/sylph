import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatHistoryController } from './createChatHistory';
import { getSession } from './api';
vi.mock('./api', () => ({ getSession: vi.fn() }));
const mockedGet = vi.mocked(getSession);
beforeEach(() => vi.resetAllMocks());

describe('recent history snapshots and live events', () => {
  it('replays only events newer than the paginated snapshot boundary', async () => {
    let finish!: (value: Awaited<ReturnType<typeof getSession>>) => void;
    mockedGet.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const controller = new ChatHistoryController<{ type: string; sessionId: string; eventSeq: number }>();
    const loading = controller.load('s');
    expect(controller.capture({ type: 'message_end', sessionId: 's', eventSeq: 10 })).toBe(true);
    expect(controller.capture({ type: 'message_start', sessionId: 's', eventSeq: 11 })).toBe(true);
    finish({ messages: [], eventSeq: 10, page: { hasMore: true, beforeCursor: 'cursor', startIndex: 20, turnOffset: 2 } });
    const result = await loading;
    expect(result?.events.map(event => event.eventSeq)).toEqual([11]);
    expect(result?.snapshot.page?.beforeCursor).toBe('cursor');
  });

  it('ignores a snapshot that resolves after cancellation', async () => {
    let finish!: (value: Awaited<ReturnType<typeof getSession>>) => void;
    mockedGet.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const controller = new ChatHistoryController();
    const loading = controller.load('old');
    controller.cancel();
    finish({ messages: [] });
    expect(await loading).toBeUndefined();
  });
});
