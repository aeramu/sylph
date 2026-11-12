import { createRoot, createSignal } from 'solid-js';
import { afterEach, expect, it, vi } from 'vitest';
import { createSessionChanges } from './createSessionChanges';
import { getSessionChanges } from './api';
import type { SessionChanges } from '../../../shared/sessionChanges.ts';
vi.mock('./api', () => ({ getSessionChanges: vi.fn() }));
const jobs = vi.hoisted(() => new Set<() => void>());
vi.mock('../../lib/afterPaint', () => ({ afterPaint: (task: () => void) => {
  jobs.add(task); return () => jobs.delete(task);
} }));
let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); jobs.clear(); vi.resetAllMocks(); });
const summary = (revision: string): SessionChanges => ({ revision, session: { files: [], added: 0, deleted: 0 }, turns: [] });
const flush = () => { const tasks = [...jobs]; jobs.clear(); tasks.forEach(task => task()); };

it('waits until history is ready and ignores a previous session response', async () => {
  let finish!: (value: SessionChanges) => void;
  vi.mocked(getSessionChanges).mockImplementation(id => id === 'a' ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(summary('b')));
  const [id, setId] = createSignal('a');
  const [ready, setReady] = createSignal(false);
  const state = createRoot(cleanup => { dispose = cleanup; return createSessionChanges({ sessionId: id, ready }); });
  flush();
  expect(getSessionChanges).not.toHaveBeenCalled();
  setReady(true); flush();
  expect(getSessionChanges).toHaveBeenCalledWith('a');
  setId('b'); flush();
  await expect.poll(() => state.value()?.revision).toBe('b');
  finish(summary('stale-a'));
  await Promise.resolve();
  expect(state.value()?.revision).toBe('b');
});

it('coalesces mutation refreshes and retries failed summaries explicitly', async () => {
  vi.mocked(getSessionChanges).mockResolvedValue(summary('r1'));
  const state = createRoot(cleanup => { dispose = cleanup; return createSessionChanges({ sessionId: () => 's', ready: () => true }); });
  flush();
  await expect.poll(() => state.value()?.revision).toBe('r1');
  state.refresh(); state.refresh(); state.refresh();
  await expect.poll(() => vi.mocked(getSessionChanges).mock.calls.length).toBe(2);
  vi.mocked(getSessionChanges).mockRejectedValueOnce(new Error('Offline'));
  state.retry();
  await expect.poll(() => state.error()).toBe('Offline');
  expect(state.value()?.revision).toBe('r1');
  vi.mocked(getSessionChanges).mockResolvedValue(summary('r2'));
  state.retry();
  await expect.poll(() => state.value()?.revision).toBe('r2');
  expect(state.error()).toBe('');
});
