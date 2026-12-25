import { createSignal, onCleanup } from 'solid-js';

export function createMobileLayout() {
  const query = window.matchMedia('(max-width: 768px)');
  const [mobile, setMobile] = createSignal(query.matches);
  const update = () => setMobile(query.matches);
  query.addEventListener('change', update);
  onCleanup(() => query.removeEventListener('change', update));
  return mobile;
}
