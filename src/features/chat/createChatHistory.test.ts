import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatHistoryController } from './createChatHistory';
import { getOlderHistory, getSession } from './api';
vi.mock('./api', () => ({ getSession: vi.fn(), getOlderHistory: vi.fn() }));
const mockedGet = vi.mocked(getSession);
beforeEach(() => vi.resetAllMocks());

describe('recent history snapshots and live events', () => {
  it('recovers loaded pages on the current branch before replaying new events', async () => {
    const controller = new ChatHistoryController();
    mockedGet.mockResolvedValue({ messages: ['recent'], eventSeq: 10, page: { startIndex: 4, turnOffset: 2, hasMore: true, beforeCursor: 'a' } });
    vi.mocked(getOlderHistory).mockImplementationOnce(async () => {
      controller.capture({ sessionId: 's', type: 'agent_end', eventSeq: 11 });
      return { messages: ['middle'], page: { startIndex: 2, turnOffset: 1, hasMore: true, beforeCursor: 'b' } };
    }).mockResolvedValueOnce({ messages: ['first'], page: { startIndex: 0, turnOffset: 0, hasMore: false } });
    const loaded = await controller.load('s', 0);
    expect(loaded?.snapshot.messages).toEqual(['first', 'middle', 'recent']);
    expect(loaded?.snapshot.page?.hasMore).toBe(false);
    expect(loaded?.events).toHaveLength(1);
  });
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
