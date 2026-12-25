import { render } from 'solid-js/web';
import { afterEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import App from './App';

vi.mock('../features/sessions/SessionSidebar', () => ({ default: () => <aside class="sidebar" /> }));
vi.mock('../features/chat/ChatInterface', () => ({ default: () => <main><textarea /></main> }));
let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); document.body.replaceChildren(); });

async function mount(width: number) {
  await page.viewport(width, 800);
  dispose = render(() => <App />, document.body);
  await expect.poll(() => document.querySelector('main')).not.toBeNull();
  return document.querySelector<HTMLElement>('.app-layout')!;
}

function swipe(x: number, dx: number, dy: number, target = document.querySelector('main')!) {
  const touch = (clientX: number, clientY: number) => new Touch({ identifier: 1, target, clientX, clientY });
  const from = touch(x, 200), to = touch(x + dx, 200 + dy);
  target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [from] }));
  target.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, touches: [to] }));
  target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, changedTouches: [to] }));
}

it.each([30, 150, 260])('opens the mobile drawer from x=%i and still supports tap dismissal', async x => {
  const layout = await mount(390);
  swipe(x, 110, 6);
  expect(layout.classList.contains('sidebar-open')).toBe(true);
  layout.querySelector<HTMLElement>('.sidebar-overlay')!.click();
  expect(layout.classList.contains('sidebar-open')).toBe(false);
});

it('ignores vertical scrolling, short gestures, left swipes and text input', async () => {
  const layout = await mount(390);
  swipe(30, 90, 200);
  swipe(30, 20, 0);
  swipe(150, -100, 0);
  swipe(30, 100, 0, document.querySelector('textarea')!);
  expect(layout.classList.contains('sidebar-open')).toBe(false);
});

it('does not open when swiping horizontally scrollable content', async () => {
  const layout = await mount(390);
  const scroller = document.createElement('div');
  scroller.style.cssText = 'width:100px; overflow-x:auto;';
  scroller.innerHTML = '<div style="width:400px">Scrollable code</div>';
  document.querySelector('main')!.append(scroller);
  swipe(150, 100, 0, scroller.firstElementChild as HTMLElement);
  expect(layout.classList.contains('sidebar-open')).toBe(false);
});

it.each(['.sidebar', '.sidebar-overlay'])('closes with a left swipe on %s', async selector => {
  const layout = await mount(390);
  swipe(100, 100, 0);
  const target = layout.querySelector<HTMLElement>(selector)!;
  swipe(200, -20, 0, target);
  swipe(200, -100, 150, target);
  swipe(100, 100, 0, target);
  expect(layout.classList.contains('sidebar-open')).toBe(true);
  swipe(200, -110, 5, target);
  expect(layout.classList.contains('sidebar-open')).toBe(false);
  swipe(100, 100, 0);
  expect(layout.classList.contains('sidebar-open')).toBe(true);
});

it('leaves desktop navigation unchanged', async () => {
  const layout = await mount(1024);
  swipe(30, 120, 0);
  expect(layout.className.trim()).toBe('app-layout');
});
