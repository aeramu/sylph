// Swipe right to open and left to close anywhere on mobile content.
// Leave scrolling, zoom, interactive controls and horizontal scrollers alone.
export function createSidebarSwipe(enabled: () => boolean, isOpen: () => boolean, setOpen: (open: boolean) => void) {
  let origin: Touch | undefined;
  let closing = false;
  const cancel = () => { origin = undefined; };
  const start = (event: TouchEvent) => {
    cancel();
    if (event.touches.length !== 1 || !enabled() || event.defaultPrevented) return;
    const touch = event.touches[0];
    if (!(event.target instanceof Element)) return;
    if (event.target.closest('button, a, input, textarea, select, [contenteditable], [role="dialog"], dialog, .cm-editor')) return;
    for (let node: Element | null = event.target; node && node !== event.currentTarget; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth && /auto|scroll/.test(getComputedStyle(node).overflowX)) return;
    }
    closing = isOpen();
    origin = touch;
  };
  const move = (event: TouchEvent) => {
    if (!origin) return;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || touch.identifier !== origin.identifier) return cancel();
    const dx = (touch.clientX - origin.clientX) * (closing ? -1 : 1);
    const dy = Math.abs(touch.clientY - origin.clientY);
    if (dx < -10 || (dy > 10 && dy > dx)) cancel();
  };
  const end = (event: TouchEvent) => {
    const from = origin;
    cancel();
    const to = event.changedTouches[0];
    if (!from || !to || to.identifier !== from.identifier || event.touches.length || !enabled()) return;
    if (isOpen() !== closing) return;
    const dx = (to.clientX - from.clientX) * (closing ? -1 : 1);
    if (dx >= 60 && dx > 2 * Math.abs(to.clientY - from.clientY)) setOpen(!closing);
  };
  return { start, move, end, cancel };
}
