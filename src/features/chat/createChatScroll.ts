import { createSignal, onCleanup, onMount } from 'solid-js';

const NEAR_BOTTOM_THRESHOLD = 80;
type Position = { pinned: boolean; top: number; anchor?: string; offset: number };
const positions = new Map<string, Position>();

/** Follow rendered geometry, not message deltas (images and editors resize later). */
export function createChatScroll() {
  const [pinnedToBottom, setPinnedToBottom] = createSignal(true);
  let area: HTMLDivElement | undefined;
  let content: HTMLDivElement | undefined;
  let frame: number | undefined;
  let observer: ResizeObserver | undefined;
  let jumpPending = false;
  let sessionKey: string | undefined;
  let restoring: Position | undefined;
  let waitingForHistory = false;

  const savePosition = () => {
    if (!sessionKey || !area || waitingForHistory) return;
    const edge = area.getBoundingClientRect().top;
    const anchor = Array.from(content?.querySelectorAll<HTMLElement>('[data-scroll-id]') ?? [])
      .find(element => element.getBoundingClientRect().bottom > edge);
    positions.delete(sessionKey);
    positions.set(sessionKey, { pinned: pinnedToBottom(), top: area.scrollTop,
      anchor: anchor?.dataset.scrollId, offset: anchor ? anchor.getBoundingClientRect().top - edge : 0 });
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
        if (restoring && !restoring.pinned) {
          const anchor = Array.from(content?.querySelectorAll<HTMLElement>('[data-scroll-id]') ?? [])
            .find(element => element.dataset.scrollId === restoring!.anchor);
          area.scrollTop = anchor
            ? area.scrollTop + anchor.getBoundingClientRect().top - area.getBoundingClientRect().top - restoring.offset
            : restoring.top;
        } else if (pinnedToBottom()) area.scrollTop = area.scrollHeight;
        restoring = undefined;
      }
      previous = measure();
      jumpPending = false;
    });
  };

  const onScroll = () => {
    if (!area || jumpPending || waitingForHistory) return;
    const next = measure();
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
    restoring = undefined;
    setPinnedToBottom(true);
    schedule();
  };

  onMount(() => {
    observer = new ResizeObserver(schedule);
    if (area) observer.observe(area);
    if (content) observer.observe(content, { box: 'border-box' });
    schedule();
  });

  onCleanup(() => {
    savePosition();
    observer?.disconnect();
    if (frame !== undefined) cancelAnimationFrame(frame);
  });

  return {
    pinnedToBottom,
    switchSession: (key: string) => {
      savePosition();
      sessionKey = key;
      restoring = positions.get(key);
      waitingForHistory = true;
      jumpPending = true;
      setPinnedToBottom(restoring?.pinned ?? true);
    },
    historyReady: () => { waitingForHistory = false; jumpPending = true; schedule(); },
    onScroll,
    scrollToBottom,
    areaRef: (element: HTMLDivElement) => { area = element; },
    contentRef: (element: HTMLDivElement) => { content = element; },
  };
}
