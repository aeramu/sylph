import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import './ImageViewer.css';

type Point = { x: number; y: number };
const origin = { x: 0, y: 0 };
const maxZoom = 16;

export default function ImageViewer(props: { src: string; name?: string; onClose: () => void }) {
  let dialog!: HTMLDialogElement;
  let stage!: HTMLDivElement;
  let image!: HTMLImageElement;
  const [view, setView] = createSignal({ ...origin, zoom: 1 });
  const [failed, setFailed] = createSignal(false);
  const pointers = new Map<number, Point>();

  function update(zoom: number, x: number, y: number) {
    const limit = (value: number, overflow: number) => {
      const edge = Math.max(0, overflow / 2);
      return Math.max(-edge, Math.min(edge, value));
    };
    setView({ zoom, x: limit(x, image.offsetWidth * zoom - stage.clientWidth),
      y: limit(y, image.offsetHeight * zoom - stage.clientHeight) });
  }

  // Keep the image point under the cursor (or pinch midpoint) stationary.
  function zoomTo(target: number, from = origin, to = from) {
    const zoom = Math.max(1, Math.min(maxZoom, target));
    const ratio = zoom / view().zoom;
    update(zoom, to.x + (view().x - from.x) * ratio, to.y + (view().y - from.y) * ratio);
  }
  function point(event: MouseEvent) {
    const rect = stage.getBoundingClientRect();
    return { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
  }
  function gesture() {
    const [a, b = a] = pointers.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
  }
  function move(event: PointerEvent) {
    if (!pointers.has(event.pointerId)) return;
    const before = gesture();
    pointers.set(event.pointerId, point(event));
    const after = gesture();
    zoomTo(view().zoom * (before.distance ? after.distance / before.distance : 1), before, after);
  }
  let dismissOnClick = false;
  let press: Point | undefined;
  let lastTap: (Point & { time: number }) | undefined;
  function down(event: PointerEvent) {
    if (event.button !== 0 || pointers.size >= 2) return;
    dismissOnClick = false;
    const position = point(event);
    press = pointers.size ? undefined : position;
    if (!press) lastTap = undefined;
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, position);
  }
  function up(event: PointerEvent) {
    if (!pointers.delete(event.pointerId) || !press) return;
    const p = point(event);
    if (Math.hypot(p.x - press.x, p.y - press.y) > 8) return;
    const bounds = image.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
      // Keep the modal in the top layer until the ensuing click is consumed.
      // Closing on pointerup lets that click hit the thumbnail underneath.
      dismissOnClick = true;
    } else if (lastTap && event.timeStamp - lastTap.time < 350 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 32) {
      zoomTo(view().zoom > 1 ? 1 : 2, p);
      lastTap = undefined;
    } else {
      lastTap = { ...p, time: event.timeStamp };
    }
  }
  function keydown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const { zoom, x, y } = view();
    switch (event.key) {
      case '+': case '=': zoomTo(zoom * 1.5); break;
      case '-': zoomTo(zoom / 1.5); break;
      case '0': zoomTo(1); break;
      case 'ArrowUp': update(zoom, x, y + 60); break;
      case 'ArrowDown': update(zoom, x, y - 60); break;
      case 'ArrowLeft': update(zoom, x + 60, y); break;
      case 'ArrowRight': update(zoom, x - 60, y); break;
      default: return;
    }
    event.preventDefault();
  }
  onMount(() => {
    dialog.showModal();
    dialog.focus({ preventScroll: true });
    const observer = new ResizeObserver(() => zoomTo(view().zoom));
    observer.observe(stage);
    onCleanup(() => { observer.disconnect(); dialog.close(); });
  });

  return (
    <dialog ref={dialog} class="image-viewer" tabIndex={-1} aria-label="Image viewer" onClose={props.onClose} on:keydown={keydown} on:touchstart={event => event.stopPropagation()}>
      <header>
        <Show when={props.name}>{name => <span>{name()}</span>}</Show>
        <button type="button" aria-label="Close image" title="Close (Esc)" onClick={() => dialog.close()}>×</button>
      </header>
      <div class="image-stage" ref={stage}
        onPointerDown={down} onPointerMove={move} onPointerUp={up}
        on:click={event => {
          event.stopPropagation();
          if (dismissOnClick) {
            dismissOnClick = false;
            event.preventDefault();
            dialog.close();
          }
        }}
        onLostPointerCapture={event => pointers.delete(event.pointerId)}
        on:wheel={event => {
          event.preventDefault();
          const delta = event.deltaMode ? event.deltaY * 16 : event.deltaY;
          zoomTo(view().zoom * Math.exp(-delta * 0.002), point(event));
        }}>
        <Show when={failed()}><span role="alert">Could not load this image.</span></Show>
        <img ref={image} src={props.src} alt={props.name || 'Attachment'} draggable={false} hidden={failed()}
          classList={{ enlarged: view().zoom > 1 }}
          style={{ transform: `translate(${view().x}px, ${view().y}px) scale(${view().zoom})` }}
          onError={() => setFailed(true)} />
      </div>
      <div class="image-controls" role="group" aria-label="Image zoom">
        <button type="button" aria-label="Zoom out" title="Zoom out (-)" disabled={view().zoom === 1} onClick={() => zoomTo(view().zoom / 1.5)}>−</button>
        <button type="button" aria-label="Reset zoom" title="Reset to fit (0)" onClick={() => zoomTo(1)}>{Math.round(view().zoom * 100)}%</button>
        <button type="button" aria-label="Zoom in" title="Zoom in (+)" disabled={view().zoom === maxZoom} onClick={() => zoomTo(view().zoom * 1.5)}>+</button>
      </div>
    </dialog>
  );
}
