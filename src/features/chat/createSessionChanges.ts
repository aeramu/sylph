import { createEffect, createSignal, onCleanup, type Accessor } from 'solid-js';
import type { SessionChanges } from '../../../shared/sessionChanges.ts';
import { afterPaint } from '../../lib/afterPaint';
import { getSessionChanges } from './api';

/** Independent, coalesced summary requests; prose deltas never trigger work. */
export function createSessionChanges(options: { sessionId: Accessor<string | undefined>; ready: Accessor<boolean> }) {
  const [value, setValue] = createSignal<SessionChanges>();
  const [pending, setPending] = createSignal(false);
  const [error, setError] = createSignal('');
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight = false;
  let dirty = false;
  let currentId: string | undefined;

  const request = async () => {
    const id = options.sessionId();
    if (!id || !options.ready()) return;
    if (inFlight) { dirty = true; return; }
    const token = generation;
    inFlight = true;
    dirty = false;
    setPending(true);
    setError('');
    try {
      const result = await getSessionChanges(id);
      if (token === generation) setValue(result);
    } catch (cause) {
      if (token === generation) setError(cause instanceof Error ? cause.message : 'Could not load file changes.');
    } finally {
      if (token === generation) {
        inFlight = false;
        setPending(false);
        if (dirty) refresh();
      }
    }
  };
  const refresh = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = undefined; void request(); }, 150);
  };
  createEffect(() => {
    const id = options.sessionId();
    const ready = options.ready();
    generation++;
    inFlight = false;
    dirty = false;
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (id !== currentId) { setValue(undefined); currentId = id; }
    setError('');
    setPending(!!id);
    if (!id || !ready) return;
    const cancel = afterPaint(() => void request());
    onCleanup(cancel);
  });
  onCleanup(() => { generation++; if (timer) clearTimeout(timer); });
  return { value, pending, error, refresh, retry: () => void request() };
}
