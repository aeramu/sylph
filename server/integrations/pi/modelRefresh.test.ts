import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ refresh: vi.fn(), sync: vi.fn() }));
vi.mock('./auth.ts', () => ({ getModelRuntime: async () => ({ refresh: mocks.refresh }) }));
vi.mock('./runtime/runtimeManager.ts', () => ({ refreshActiveModelMetadata: mocks.sync }));
import { refreshModelCatalog, startModelRefreshTimer } from './modelRefresh.ts';

beforeEach(() => { vi.clearAllMocks(); mocks.refresh.mockResolvedValue({ aborted: false, errors: new Map() }); });
describe('catalog refresh', () => {
  it('forces network refresh, synchronizes sessions, and deduplicates requests', async () => {
    const first = refreshModelCatalog();
    expect(refreshModelCatalog()).toBe(first);
    expect(await first).toEqual({ ok: true, aborted: false, errors: [] });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledWith(expect.objectContaining({ allowNetwork: true, force: true }));
    expect(mocks.sync).toHaveBeenCalledOnce();
  });
  it('reports partial failures and allows retries', async () => {
    mocks.refresh.mockResolvedValueOnce({ aborted: true, errors: new Map([['openai-codex', new Error('offline')]]) });
    expect(await refreshModelCatalog()).toEqual({ ok: false, aborted: true, errors: [{ provider: 'openai-codex', message: 'offline' }] });
    expect((await refreshModelCatalog()).ok).toBe(true);
  });
  it('clears the single-flight guard after rejection', async () => {
    mocks.refresh.mockRejectedValueOnce(new Error('failed'));
    await expect(refreshModelCatalog()).rejects.toThrow('failed');
    expect((await refreshModelCatalog()).ok).toBe(true);
  });
  it('refreshes on startup and every six hours without forcing freshness', async () => {
    vi.useFakeTimers();
    const timer = startModelRefreshTimer();
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(mocks.refresh).toHaveBeenCalledWith(expect.objectContaining({ force: false }));
      await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000);
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
    } finally { clearInterval(timer); vi.useRealTimers(); }
  });
});
