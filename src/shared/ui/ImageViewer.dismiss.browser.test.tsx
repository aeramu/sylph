import { createSignal, Show } from 'solid-js';
import { render } from 'solid-js/web';
import { expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import ImageViewer from './ImageViewer';

it('consumes background clicks before closing above a thumbnail', async () => {
  await page.viewport(320, 568);
  const host = document.createElement('div');
  document.body.append(host);
  const opened = vi.fn();
  const src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>');
  const dispose = render(() => {
    const [visible, setVisible] = createSignal(false);
    return <>
      <button style={{ position: 'fixed', inset: '0' }} onClick={() => { opened(); setVisible(true); }}>Thumbnail</button>
      <Show when={visible()}><ImageViewer src={src} onClose={() => setVisible(false)}/></Show>
    </>;
  }, host);
  try {
    await userEvent.click(host.querySelector('button')!);
    const dialog = host.querySelector('dialog')!;
    const stage = host.querySelector<HTMLElement>('.image-stage')!;
    await host.querySelector('img')!.decode();
    stage.setPointerCapture = vi.fn();
    for (const type of ['pointerdown', 'pointerup']) {
      stage.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX: 5, clientY: 100, bubbles: true }));
    }
    expect(dialog.open).toBe(true);
    expect(document.elementFromPoint(5, 100)).toBe(stage);
    await userEvent.click(stage, { position: { x: 5, y: 5 } });
    await vi.waitFor(() => expect(host.querySelector('dialog')).toBeNull());
    expect(opened).toHaveBeenCalledOnce();
  } finally {
    dispose();
    host.remove();
  }
});
