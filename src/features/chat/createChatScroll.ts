import { createSignal, onCleanup, onMount } from 'solid-js';

const NEAR_BOTTOM_THRESHOLD = 80;
type Position = { pinned: boolean; top: number; anchor?: string; offset: number };
const positions = new Map<string, Position>();

/** Follow rendered geometry, not message deltas (images and editors resize later). */
export function createChatScroll(options: { onGeometryChange?: (area: HTMLDivElement) => void } = {}) {
  const [pinnedToBottom, setPinnedToBottom] = createSignal(true);
  let area: HTMLDivElement | undefined;
  let content: HTMLDivElement | undefined;
  let frame: number | undefined;
  let observer: ResizeObserver | undefined;
  let jumpPending = false;
  let sessionKey: string | undefined;
  let restoring: Position | undefined;
  let waitingForHistory = false;
  // A request may outlive a user scroll. Freeze the anchor only when the
  // response commits, not for the entire network round trip.
  let prepend: { phase: 'loading' } | { phase: 'restore'; anchor: Position } | undefined;

  // iOS can discard scrollTop writes while a touch or momentum scroll is active.
  // Fetch immediately, but wait for a quiet interval before inserting the page.
  let touching = false;
  let momentum: number | undefined;
  let resume: (() => void) | undefined;
  let settled: Position | undefined;
  const resetSwipe = () => {
    touching = false;
    clearTimeout(momentum);
    momentum = undefined;
    settled = undefined;
    resume?.();
    resume = undefined;
  };
  const startSwipe = () => {
    clearTimeout(momentum);
    momentum = undefined;
    touching = true;
    settled = undefined;
  };
  const endSwipe = () => {
    touching = false;
    clearTimeout(momentum);
    momentum = window.setTimeout(resetSwipe, 120);
  };
  const waitForSwipe = () => touching || momentum !== undefined
    ? new Promise<void>(resolve => { resume?.(); resume = resolve; }) : undefined;

  const capturePosition = (): Position => {
    const edge = area?.getBoundingClientRect().top ?? 0;
    const anchor = Array.from(content?.querySelectorAll<HTMLElement>('[data-scroll-id]') ?? [])
      .find(element => element.getBoundingClientRect().bottom > edge);
    return { pinned: pinnedToBottom(), top: area?.scrollTop ?? 0,
      anchor: anchor?.dataset.scrollId, offset: anchor ? anchor.getBoundingClientRect().top - edge : 0 };
  };
  const restorePosition = (position: Position) => {
    if (!area) return;
    const anchor = Array.from(content?.querySelectorAll<HTMLElement>('[data-scroll-id]') ?? [])
      .find(element => element.dataset.scrollId === position.anchor);
    area.scrollTop = anchor
      ? area.scrollTop + anchor.getBoundingClientRect().top - area.getBoundingClientRect().top - position.offset
      : position.top;
  };

  const savePosition = () => {
    if (!sessionKey || !area || waitingForHistory) return;
    positions.delete(sessionKey);
    positions.set(sessionKey, capturePosition());
    if (positions.size > 100) positions.delete(positions.keys().next().value!);
  };
  let previous = { top: 0, height: 0, client: 0 };

  const measure = () => area
    ? { top: area.scrollTop, height: area.scrollHeight, client: area.clientHeight }
    : previous;

  const schedule = () => {
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      if (area && !waitingForHistory) {
        if (restoring && !restoring.pinned) restorePosition(restoring);
        else if (pinnedToBottom()) area.scrollTop = area.scrollHeight;
        restoring = undefined;
      }
      previous = measure();
      jumpPending = false;
      if (area && !waitingForHistory) options.onGeometryChange?.(area);
    });
  };

  const onScroll = () => {
    if (!area || jumpPending || waitingForHistory) return;
    if (momentum !== undefined) endSwipe();
    const next = measure();
    if (settled && Math.abs(next.top - settled.top) > 1) settled = undefined;
    const maximum = Math.max(0, next.height - next.client);
    const resized = next.height !== previous.height || next.client !== previous.client;
    // Resizing can generate scroll events or clamp scrollTop. Don't mistake
    // those for the reader leaving the bottom before the next animation frame.
    if (pinnedToBottom() && resized && next.top >= Math.min(previous.top, maximum) - 1) {
      schedule();
    } else {
      setPinnedToBottom(maximum - next.top <= NEAR_BOTTOM_THRESHOLD);
    }
    previous = next;
  };

  const scrollToBottom = () => {
    // A session reset may queue a scroll event from clearing the old history.
    // Keep that stale event from cancelling the explicit jump before it runs.
    jumpPending = true;
    settled = undefined;
    restoring = undefined;
    prepend = undefined;
    setPinnedToBottom(true);
    schedule();
  };

  onMount(() => {
    area?.addEventListener('touchstart', startSwipe, { passive: true });
    area?.addEventListener('touchend', endSwipe, { passive: true });
    area?.addEventListener('touchcancel', endSwipe, { passive: true });
    observer = new ResizeObserver(() => {
      // Late image and code layout above the anchor must not move the reader.
      // Stop correcting as soon as they scroll, even before a scroll event fires.
      if (area && settled && !pinnedToBottom() && !waitingForHistory) {
        if (Math.abs(area.scrollTop - settled.top) > 1) settled = undefined;
        else {
          restorePosition(settled);
          settled.top = area.scrollTop;
        }
      }
      schedule();
    });
    if (area) observer.observe(area);
    if (content) observer.observe(content, { box: 'border-box' });
    schedule();
  });

  onCleanup(() => {
    savePosition();
    area?.removeEventListener('touchstart', startSwipe);
    area?.removeEventListener('touchend', endSwipe);
    area?.removeEventListener('touchcancel', endSwipe);
    resetSwipe();
    observer?.disconnect();
    if (frame !== undefined) cancelAnimationFrame(frame);
  });

  return {
    pinnedToBottom,
    waitForSwipe,
    switchSession: (key: string) => {
      savePosition();
      resetSwipe();
      sessionKey = key;
      restoring = positions.get(key);
      prepend = undefined;
      waitingForHistory = true;
      jumpPending = true;
      setPinnedToBottom(restoring?.pinned ?? true);
    },
    historyReady: () => { waitingForHistory = false; jumpPending = true; schedule(); },
    beginRecovery: () => {
      settled = undefined;
      prepend = undefined;
      restoring = capturePosition();
      waitingForHistory = true;
    },
    beforePrepend: () => {
      // A click can precede the native scroll event. Read actual geometry
      // now, before a pending resize frame can pull us back to the bottom.
      const { top, height, client } = measure();
      if (height - client - top > NEAR_BOTTOM_THRESHOLD) setPinnedToBottom(false);
      prepend = { phase: 'loading' };
    },
    commitPrepend: (commit: () => void) => {
      if (prepend?.phase === 'loading') prepend = { phase: 'restore', anchor: capturePosition() };
      jumpPending = true;
      commit();
    },
    afterPrepend: () => {
      // Restore after the pagination control updates, before another frame
      // can expose the inserted rows or overwrite continued touch scrolling.
      if (prepend?.phase === 'restore' && !pinnedToBottom()) {
        restorePosition(prepend.anchor);
        settled = { ...prepend.anchor, top: area?.scrollTop ?? 0 };
        previous = measure();
        jumpPending = false;
      }
      prepend = undefined;
      schedule();
    },
    onScroll,
    scrollToBottom,
    areaRef: (element: HTMLDivElement) => { area = element; },
    contentRef: (element: HTMLDivElement) => { content = element; },
  };
}
