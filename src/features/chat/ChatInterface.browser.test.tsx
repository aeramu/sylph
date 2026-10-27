import { createSignal } from 'solid-js';
import { createChatScroll } from './createChatScroll';
import { render } from 'solid-js/web';
import { afterEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import ChatInterface from './ChatInterface';
import '../../index.css';

vi.mock('../composer/Composer', () => ({ default: () => <div style={{ height: '80px', 'flex-shrink': 0 }}>Composer</div> }));
vi.mock('./components/ChatRightPanel', () => ({ default: () => null }));
let dispose: (() => void) | undefined;
let nextSession = 0;
afterEach(() => { dispose?.(); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

function snapshot(id: string) {
  return { messages: Array.from({ length: 50 }, (_, index) => ({ id: `${id}-${index}`, role: index % 2 ? 'assistant' : 'user', content: `History ${id.split('-')[0]} ${index}\n\nThis is a paragraph of chat history.\n\nThis is more chat history.` })), status: 'idle' };
}
async function mount() {
  let stream: { onmessage?: (event: MessageEvent<string>) => void } | undefined;
  vi.stubGlobal('EventSource', class {
    onmessage?: (event: MessageEvent<string>) => void;
    constructor() { stream = this; }
    close() {}
  });
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const path = new URL(input, window.location.origin).pathname;
    const session = path.match(/^\/api\/sessions\/([^/]+)$/);
    const body = session ? snapshot(session[1]) : path === '/api/models' ? { models: [] }
      : path === '/api/projects' ? { projects: [] } : path.includes('/commands') ? { commands: [] } : {};
    return Response.json(body);
  }));
  const suffix = ++nextSession;
  const [id, selectId] = createSignal(`alpha-${suffix}`);
  const setId = (name: string) => selectId(`${name}-${suffix}`);
  const host = document.createElement('div');
  host.style.cssText = 'width: 800px; height: 600px;';
  document.body.append(host);
  dispose = render(() => <ChatInterface activeSessionId={id()} onSessionCreated={() => {}} onLogin={() => {}} />, host);
  await expect.poll(() => host.textContent?.includes('History alpha 49')).toBe(true);
  const area = host.querySelector('.messages-area') as HTMLElement;
  await expect.poll(() => distance(area)).toBeLessThanOrEqual(2);
  const emit = (event: Record<string, unknown>) => stream?.onmessage?.(new MessageEvent('message', {
    data: JSON.stringify({ sessionId: id(), ...event }),
  }));
  return { host, area, setId, emit };
}
const distance = (area: HTMLElement) => area.scrollHeight - area.scrollTop - area.clientHeight;
it('opens loaded history at the latest message', async () => {
  const { area } = await mount();
  expect(area.scrollHeight).toBeGreaterThan(area.clientHeight);
  expect(distance(area)).toBeLessThanOrEqual(2);
});
it('opens another session at its latest message after reading older history', async () => {
  const { host, area, setId } = await mount();
  area.scrollTop = 0;
  area.dispatchEvent(new Event('scroll'));
  setId('beta');
  await expect.poll(() => host.textContent?.includes('History beta 49')).toBe(true);
  await expect.poll(() => distance(area)).toBeLessThanOrEqual(2);
});
it('keeps the latest message visible when already pinned content changes height asynchronously', async () => {
  const { host, area } = await mount();
  area.scrollTop = area.scrollHeight;
  area.dispatchEvent(new Event('scroll'));
  const content = host.querySelectorAll('.message-content');
  (content[content.length - 1] as HTMLElement).style.height = '1000px';
  await expect.poll(() => distance(area)).toBeLessThanOrEqual(2);
});
it('stays at the latest message when the viewport shrinks', async () => {
  const { host, area } = await mount();
  area.scrollTop = area.scrollHeight;
  area.dispatchEvent(new Event('scroll'));
  host.style.height = '400px';
  await expect.poll(() => distance(area)).toBeLessThanOrEqual(2);
});
it('does not drag a reader down when content grows', async () => {
  const { host, area } = await mount();
  area.scrollTop = 500;
  area.dispatchEvent(new Event('scroll'));
  const before = area.scrollTop;
  const content = host.querySelectorAll('.message-content');
  (content[content.length - 1] as HTMLElement).style.height = '1000px';
  await new Promise(resolve => setTimeout(resolve, 100));
  expect(area.scrollTop).toBe(before);
});

it('offers Jump to latest while reading history and resumes following on click', async () => {
  const { host, area } = await mount();
  expect(host.querySelector('.jump-to-latest')).toBeNull();
  area.scrollTop = 500;
  area.dispatchEvent(new Event('scroll'));
  const jump = page.getByRole('button', { name: 'Jump to latest' });
  await expect.element(jump).toBeVisible();
  await userEvent.click(jump);
  await expect.poll(() => distance(area)).toBeLessThanOrEqual(2);
  await expect.element(jump).not.toBeInTheDocument();

  const content = host.querySelector('.messages-content') as HTMLElement;
  content.style.paddingBottom = '300px';
  await expect.poll(() => distance(area)).toBeLessThanOrEqual(2);
});

it('does not pull readers down when the viewport shrinks', async () => {
  const { host, area } = await mount();
  area.scrollTop = 500;
  area.dispatchEvent(new Event('scroll'));
  const before = area.scrollTop;
  host.style.height = '400px';
  await new Promise(resolve => setTimeout(resolve, 100));
  expect(area.scrollTop).toBe(before);
  await expect.element(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible();
});

it('leaves pending follow mode when the user scrolls up during a resize', async () => {
  const { host, area } = await mount();
  const content = host.querySelector('.messages-content') as HTMLElement;
  content.style.paddingBottom = '300px';
  area.scrollTop -= 500;
  area.dispatchEvent(new Event('scroll'));
  const before = area.scrollTop;
  await new Promise(resolve => setTimeout(resolve, 100));
  expect(area.scrollTop).toBe(before);
  await expect.element(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible();
});

it('follows streamed deltas but preserves the reader position after scrolling up', async () => {
  const { host, area, emit } = await mount();
  emit({ type: 'message_start', message: { id: 'live', role: 'assistant' } });
  emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'A streamed answer.\n\n'.repeat(30) } });
  await expect.poll(() => host.textContent?.includes('A streamed answer.')).toBe(true);
  await expect.poll(() => distance(area)).toBeLessThanOrEqual(2);

  area.scrollTop = 500;
  area.dispatchEvent(new Event('scroll'));
  const before = area.scrollTop;
  emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'More streamed text.\n\n'.repeat(30) } });
  await expect.poll(() => host.textContent?.includes('More streamed text.')).toBe(true);
  await new Promise(resolve => setTimeout(resolve, 100));
  expect(area.scrollTop).toBe(before);
  await expect.element(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible();
});

it('resumes following when the reader scrolls back near the bottom', async () => {
  const { host, area } = await mount();
  area.scrollTop = 500;
  area.dispatchEvent(new Event('scroll'));
  await expect.element(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible();

  area.scrollTop = area.scrollHeight - area.clientHeight - 20;
  area.dispatchEvent(new Event('scroll'));
  expect(host.querySelector('.jump-to-latest')).toBeNull();
  (host.querySelector('.messages-content') as HTMLElement).style.paddingBottom = '300px';
  await expect.poll(() => distance(area)).toBeLessThanOrEqual(2);
});

it('does not let a stale history scroll event cancel an explicit jump', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  let scroll!: ReturnType<typeof createChatScroll>;
  let area!: HTMLDivElement;
  dispose = render(() => {
    scroll = createChatScroll();
    return <div ref={element => { area = element; scroll.areaRef(element); }}
      style={{ height: '200px', overflow: 'auto' }} onScroll={scroll.onScroll}>
      <div ref={scroll.contentRef} style={{ height: '1000px' }} />
    </div>;
  }, host);
  await expect.poll(() => distance(area)).toBeLessThanOrEqual(2);
  area.scrollTop = 0;
  area.dispatchEvent(new Event('scroll'));
  expect(scroll.pinnedToBottom()).toBe(false);

  scroll.scrollToBottom();
  area.dispatchEvent(new Event('scroll'));
  expect(scroll.pinnedToBottom()).toBe(true);
  await expect.poll(() => distance(area)).toBeLessThanOrEqual(2);
});

it('restores an anchored reading position when returning to a session', async () => {
  const { host, area, setId } = await mount();
  area.scrollTop = 700;
  area.dispatchEvent(new Event('scroll'));
  const before = area.scrollTop;
  setId('beta');
  await expect.poll(() => host.textContent?.includes('History beta 49')).toBe(true);
  await expect.poll(() => distance(area)).toBeLessThanOrEqual(2);
  setId('alpha');
  await expect.poll(() => host.textContent?.includes('History alpha 49')).toBe(true);
  await expect.poll(() => Math.abs(area.scrollTop - before)).toBeLessThanOrEqual(2);
  await expect.element(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible();
});

it('returns to the latest message for a session that was following the bottom', async () => {
  const { host, area, setId } = await mount();
  setId('beta');
  await expect.poll(() => host.textContent?.includes('History beta 49')).toBe(true);
  await expect.poll(() => distance(area)).toBeLessThanOrEqual(2);
  area.scrollTop = 700;
  area.dispatchEvent(new Event('scroll'));
  setId('alpha');
  await expect.poll(() => host.textContent?.includes('History alpha 49')).toBe(true);
  await expect.poll(() => distance(area)).toBeLessThanOrEqual(2);
  expect(host.querySelector('.jump-to-latest')).toBeNull();
});
