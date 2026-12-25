import { render } from 'solid-js/web';
import { expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import ImageViewer from './ImageViewer';

it('fits a phone screen, isolates touch, supports pinch, drag, double tap and Escape', async () => {
  await page.viewport(320, 568);
  const host = document.createElement('div');
  document.body.append(host);
  const swipe = vi.fn();
  host.addEventListener('touchstart', swipe);
  const close = vi.fn();
  const src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"/>');
  const dispose = render(() => <ImageViewer src={src} name={'long'.repeat(50)} onClose={close}/>, host);
  try {
    const stage = host.querySelector<HTMLElement>('.image-stage')!;
    const image = host.querySelector('img')!;
    expect(document.activeElement).toBe(host.querySelector('dialog'));
    expect(host.querySelector('header button')!.matches(':focus-visible')).toBe(false);
    await image.decode();
    expect(image.offsetWidth).toBe(320);
    for (const button of host.querySelectorAll('button')) {
      const rect = button.getBoundingClientRect();
      expect(rect.right).toBeLessThanOrEqual(320);
      expect(rect.bottom).toBeLessThanOrEqual(568);
      expect(rect.height).toBeGreaterThanOrEqual(44);
    }
    stage.dispatchEvent(new Event('touchstart', { bubbles: true }));
    expect(swipe).not.toHaveBeenCalled();
    expect(getComputedStyle(stage).touchAction).toBe('none');
    // Synthetic pointers aren't registered with Chromium's capture API.
    stage.setPointerCapture = vi.fn();
    const touch = (type: string, id: number, x: number) => stage.dispatchEvent(new PointerEvent(`pointer${type}`, {
      pointerId: id, pointerType: 'touch', clientX: x, clientY: 280, bubbles: true,
    }));
    touch('down', 1, 110);
    touch('down', 2, 210);
    touch('move', 2, 310);
    touch('up', 2, 310);
    expect(host.textContent).toContain('200%');
    const left = image.getBoundingClientRect().left;
    touch('move', 1, 70);
    touch('up', 1, 70);
    expect(image.getBoundingClientRect().left).toBeCloseTo(left - 40);
    for (let i = 0; i < 2; i++) {
      touch('down', 3, 160);
      touch('up', 3, 160);
    }
    expect(host.textContent).toContain('100%');
    await userEvent.keyboard('=');
    expect(host.textContent).toContain('150%');
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  } finally {
    dispose();
    host.remove();
  }
});
