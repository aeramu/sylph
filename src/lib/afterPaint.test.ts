import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { afterPaint } from './afterPaint';

let frames: Map<number, () => void>;
let idle: Map<number, () => void>;
let nextId: number;
const flush = (queue: Map<number, () => void>) => {
  const callbacks = [...queue.values()]; queue.clear(); callbacks.forEach(callback => callback());
};
beforeEach(() => {
  frames = new Map(); idle = new Map(); nextId = 0;
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => { frames.set(++nextId, callback); return nextId; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  vi.stubGlobal('window', {
    requestIdleCallback: (callback: () => void) => { idle.set(++nextId, callback); return nextId; },
    cancelIdleCallback: (id: number) => idle.delete(id),
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('waits for a paint opportunity before queuing idle work', () => {
  const task = vi.fn();
  afterPaint(task);
  flush(frames);
  expect(task).not.toHaveBeenCalled();
  expect(idle.size).toBe(0);
  flush(frames);
  expect(task).not.toHaveBeenCalled();
  flush(idle);
  expect(task).toHaveBeenCalledOnce();
});

it('cancels both animation frames and idle work', () => {
  const task = vi.fn();
  const early = afterPaint(task);
  flush(frames); early(); flush(frames);
  expect(idle.size).toBe(0);
  const late = afterPaint(task);
  flush(frames); flush(frames); late(); flush(idle);
  expect(task).not.toHaveBeenCalled();
});

it('uses a cancellable timer fallback when idle callbacks are unavailable', () => {
  vi.stubGlobal('window', {});
  const task = vi.fn();
  const cancel = afterPaint(task);
  flush(frames); flush(frames);
  expect(task).not.toHaveBeenCalled();
  cancel(); vi.runAllTimers();
  expect(task).not.toHaveBeenCalled();
  afterPaint(task);
  flush(frames); flush(frames); vi.runAllTimers();
  expect(task).toHaveBeenCalledOnce();
});
