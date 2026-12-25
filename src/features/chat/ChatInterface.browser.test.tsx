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
async function mount(options: { paginated?: boolean; shortHistory?: boolean; running?: boolean; diffResponse?: () => Promise<Response>; olderResponse?: () => Promise<Response> } = {}) {
  let stream: { onerror?: () => void; onmessage?: (event: MessageEvent<string>) => void } | undefined;
  vi.stubGlobal('EventSource', class {
    onmessage?: (event: MessageEvent<string>) => void;
    constructor() { stream = this; }
    close() {}
  });
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const path = new URL(input, window.location.origin).pathname;
    const session = path.match(/^\/api\/sessions\/([^/]+)$/);
    const older = path.match(/^\/api\/sessions\/([^/]+)\/history$/);
    const history = (id: string) => {
      const data = snapshot(id);
      if (options.shortHistory) return { messages: data.messages.slice(-2).map(message => ({ ...message, content: 'Short recent turn' })),
        page: { hasMore: true, beforeCursor: `older-${id}`, startIndex: 48, turnOffset: 24 } };
      if (!options.paginated) return data;
      const messages: any[] = [...data.messages];
      messages[47] = { id: `${id}-47`, role: 'assistant', content: [
        { type: 'thinking', thinking: 'Checking recent work' },
        { type: 'toolCall', id: 'recent-tool', name: 'bash', arguments: { command: 'pwd' } },
      ] };
      messages.splice(48, 0, { role: 'toolResult', toolCallId: 'recent-tool', content: [{ type: 'text', text: 'Recent tool result' }] });
      return { ...data, ...(options.running ? { isStreaming: true, eventSeq: 10, streamingMessage: { id: 'streamed-assistant', role: 'assistant', content: [{ type: 'text', text: 'In progress' }] } } : {}), messages: messages.slice(40), page: { hasMore: true, beforeCursor: `older-${id}`, startIndex: 40, turnOffset: 20 } };
    };
    if (path.endsWith('/changes') && options.diffResponse) return options.diffResponse();
    if (older && options.olderResponse) return options.olderResponse();
    if (path.endsWith('/changes')) return Response.json({ revision: 'r1', session: { files: [], added: 0, deleted: 0 }, turns: [] });
    const body = older ? { messages: snapshot(older[1]).messages.slice(0, 40), page: { hasMore: false, startIndex: 0, turnOffset: 0 } }
      : session ? history(session[1]) : path === '/api/models' ? { models: [] }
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
  await expect.poll(() => host.textContent?.includes(options.shortHistory ? 'Short recent turn' : 'History alpha 49')).toBe(true);
  const area = host.querySelector('.messages-area') as HTMLElement;
  await expect.poll(() => distance(area)).toBeLessThanOrEqual(2);
  const emit = (event: Record<string, unknown>) => stream?.onmessage?.(new MessageEvent('message', {
    data: JSON.stringify({ sessionId: id(), ...event }),
  }));
  const reconnect = () => {
    emit({ type: 'connection_established' });
    stream?.onerror?.();
    emit({ type: 'connection_established' });
  };
  return { host, area, setId, emit, reconnect };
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
it('flushes queued text immediately when a streamed message ends', async () => {
  const { host, emit } = await mount();
  emit({ type: 'message_start', message: { role: 'assistant', id: 'live-final' } });
  emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: '**Final streamed text**' } });
  expect(host.textContent).not.toContain('Final streamed text');
  emit({ type: 'message_end', message: { role: 'assistant' } });
  expect(host.querySelector('strong')?.textContent).toBe('Final streamed text');
});
it('does not apply queued deltas to another session after navigation', async () => {
  const { host, setId, emit } = await mount();
  emit({ type: 'message_start', message: { role: 'assistant', id: 'live-old' } });
  emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'Old queued response' } });
  setId('beta');
  await expect.poll(() => host.textContent?.includes('History beta 49')).toBe(true);
  await new Promise(resolve => setTimeout(resolve, 100));
  expect(host.textContent).not.toContain('Old queued response');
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

it('keeps the visible message in place in the same update that inserts older history', async () => {
  const { host, area } = await mount({ paginated: true });
  // Simulate a browser without native scroll anchoring.
  area.style.overflowAnchor = 'none';
  area.scrollTop = 50;
  const recent = host.querySelector<HTMLElement>('[data-scroll-id]')!;
  const before = recent.getBoundingClientRect().top;
  let shift: number | undefined;
  const observer = new MutationObserver(() => {
    if (shift === undefined && host.textContent?.includes('History alpha 0')) {
      shift = recent.getBoundingClientRect().top - before;
    }
  });
  observer.observe(area, { childList: true, subtree: true });
  try {
    area.dispatchEvent(new Event('scroll'));
    await expect.poll(() => shift).toBeDefined();
    expect(Math.abs(shift!)).toBeLessThanOrEqual(2);
  } finally {
    observer.disconnect();
  }
});

it('prepends complete older turns without remounting grouped recent work or shifting the reading anchor', async () => {
  const { host, area } = await mount({ paginated: true });
  await expect.element(page.getByRole('button', { name: 'Load older messages' })).toBeVisible();
  expect(host.textContent).not.toContain('History alpha 0');
  const work = host.querySelector('.tool-group')!;
  expect(work).not.toBeNull();
  const toggle = work.querySelector<HTMLButtonElement>('.tool-group-header')!;
  toggle.click();
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  const recent = host.querySelector<HTMLElement>('[data-scroll-id$="-44"]')!;
  area.scrollTop = recent.offsetTop - area.offsetTop;
  const before = recent.getBoundingClientRect().top - area.getBoundingClientRect().top;
  // No synthetic scroll is needed: the explicit control must also work.
  host.querySelector<HTMLButtonElement>('.history-pagination button')!.click();
  await expect.poll(() => host.textContent?.includes('History alpha 0')).toBe(true);
  await expect.poll(() => Math.abs(recent.getBoundingClientRect().top - area.getBoundingClientRect().top - before)).toBeLessThanOrEqual(2);
  expect(host.querySelector('.tool-group')).toBe(work);
  expect(work.querySelector('.tool-group-header')).toBe(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(host.querySelector('.history-pagination')).toBeNull();
});

it('keeps loaded older history and reading position after SSE recovery', async () => {
  const { host, area, reconnect } = await mount({ paginated: true });
  host.querySelector<HTMLButtonElement>('.history-pagination button')!.click();
  await expect.poll(() => host.textContent?.includes('History alpha 0')).toBe(true);
  await new Promise(resolve => requestAnimationFrame(resolve));
  area.scrollTop = 350;
  area.dispatchEvent(new Event('scroll'));
  reconnect();
  await expect.poll(() => (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls
    .filter(([url]) => String(url).includes('/history?')).length).toBe(2);
  await expect.poll(() => host.querySelector('.messages-content')?.getAttribute('aria-busy')).toBe('false');
  await new Promise(resolve => requestAnimationFrame(resolve));
  expect(host.textContent).toContain('History alpha 0');
  expect(host.textContent).toContain('History alpha 49');
  expect(host.querySelector('.history-pagination')).toBeNull();
  expect(Math.abs(area.scrollTop - 350)).toBeLessThanOrEqual(2);
});

it('does not insert older messages during an active swipe', async () => {
  const { host, area } = await mount({ paginated: true });
  area.dispatchEvent(new Event('touchstart'));
  area.scrollTop = 0;
  area.dispatchEvent(new Event('scroll'));
  await new Promise(resolve => setTimeout(resolve, 180));
  expect(host.textContent?.includes('History alpha 0')).toBe(false);
  area.dispatchEvent(new Event('touchend'));
  for (let i = 0; i < 3; i++) {
    await new Promise(resolve => setTimeout(resolve, 50));
    area.dispatchEvent(new Event('scroll'));
  }
  expect(host.textContent?.includes('History alpha 0')).toBe(false);
  await expect.poll(() => host.textContent?.includes('History alpha 0')).toBe(true);
  expect(getComputedStyle(host.querySelector('[data-scroll-id] > .message')!).animationName).toBe('none');
  expect(area.scrollTop).toBeGreaterThan(100);
});

it('compensates for late growth above the reader after loading an older turn', async () => {
  const { host, area } = await mount({ paginated: true });
  area.style.overflowAnchor = 'none';
  const recent = host.querySelector<HTMLElement>('[data-scroll-id]')!;
  area.scrollTop = 0;
  area.dispatchEvent(new Event('scroll'));
  await expect.poll(() => host.textContent?.includes('History alpha 0')).toBe(true);
  const before = recent.getBoundingClientRect().top;
  const older = host.querySelector<HTMLElement>('[data-scroll-id]')!;
  older.style.paddingTop = '600px';
  await new Promise(resolve => setTimeout(resolve, 100));
  expect(Math.abs(recent.getBoundingClientRect().top - before)).toBeLessThanOrEqual(2);
  area.scrollTop -= 250;
  area.dispatchEvent(new Event('scroll'));
  await new Promise(resolve => requestAnimationFrame(resolve));
  expect(recent.getBoundingClientRect().top - before).toBeCloseTo(250, 0);
});

it('loads older history when scrolling to the top', async () => {
  const { host, area } = await mount({ paginated: true });
  area.scrollTop = 0;
  area.dispatchEvent(new Event('scroll'));
  await expect.poll(() => host.textContent?.includes('History alpha 0')).toBe(true);
  const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls;
  expect(calls.filter(([url]) => String(url).includes('/history?'))).toHaveLength(1);
  expect(calls.some(([url]) => String(url).includes('/diff-history?'))).toBe(false);
});

it('keeps existing messages visible after an older-page failure and allows retry', async () => {
  let attempts = 0;
  const { host } = await mount({ paginated: true, olderResponse: async () => {
    attempts++;
    return attempts === 1 ? Response.json({ error: 'Network interrupted' }, { status: 503 })
      : Response.json({ messages: [{ id: 'older-user', role: 'user', content: 'Recovered older message' }],
        page: { hasMore: false, startIndex: 0, turnOffset: 0 } });
  } });
  host.querySelector<HTMLButtonElement>('.history-pagination button')!.click();
  await expect.poll(() => host.textContent?.includes('Network interrupted')).toBe(true);
  expect(host.textContent).toContain('History alpha 49');
  host.querySelector<HTMLButtonElement>('.history-pagination button')!.click();
  await expect.poll(() => host.textContent?.includes('Recovered older message')).toBe(true);
});

it('ignores an older page that finishes after switching sessions', async () => {
  let finish!: (value: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  const { host, setId } = await mount({ paginated: true, olderResponse: () => pending });
  host.querySelector<HTMLButtonElement>('.history-pagination button')!.click();
  setId('beta');
  await expect.poll(() => host.textContent?.includes('History beta 49')).toBe(true);
  finish(Response.json({ messages: [{ id: 'stale', role: 'user', content: 'Stale older page' }],
    page: { hasMore: false, startIndex: 0, turnOffset: 0 } }));
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(host.textContent).not.toContain('Stale older page');
  expect(host.textContent).toContain('History beta 49');
});

it('hydrates a paginated running snapshot and continues streaming while older history loads', async () => {
  let finish!: (value: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  const { host, emit } = await mount({ paginated: true, running: true, olderResponse: () => pending });
  await expect.poll(() => host.textContent?.includes('In progress')).toBe(true);
  host.querySelector<HTMLButtonElement>('.history-pagination button')!.click();
  emit({ type: 'message_update', eventSeq: 11, assistantMessageEvent: { type: 'text_delta', delta: ' and live reply' } });
  finish(Response.json({ messages: [{ id: 'old-user', role: 'user', content: 'Older request' }],
    page: { hasMore: false, startIndex: 0, turnOffset: 0 } }));
  await expect.poll(() => host.textContent?.includes('Older request')).toBe(true);
  await expect.poll(() => host.textContent?.includes('In progress and live reply')).toBe(true);
  expect(host.querySelectorAll('[data-scroll-id="streamed-assistant"]')).toHaveLength(1);
});

it('automatically loads changes without waiting for the Changes panel or retrying failures in a loop', async () => {
  let attempts = 0;
  const { host } = await mount({ paginated: true, diffResponse: async () => {
    attempts++;
    return Response.json({ error: 'Changes unavailable' }, { status: 503 });
  } });
  await expect.poll(() => attempts).toBe(1);
  expect(host.textContent).not.toContain('Load file changes');
  expect(host.textContent).toContain('History alpha 49');
  await new Promise(resolve => setTimeout(resolve, 200));
  expect(attempts).toBe(1);
});

it('refreshes changes after a file mutation but not after streamed prose', async () => {
  let requests = 0;
  const { emit } = await mount({ paginated: true, diffResponse: async () => {
    requests++;
    return Response.json({ revision: `r${requests}`, session: { files: [], added: 0, deleted: 0 }, turns: [] });
  } });
  await expect.poll(() => requests).toBe(1);
  emit({ type: 'message_start', message: { id: 'active', role: 'assistant', content: [] } });
  emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'Writing' } });
  await new Promise(resolve => setTimeout(resolve, 200));
  expect(requests).toBe(1);
  emit({ type: 'tool_execution_start', toolCallId: 'w', toolName: 'write', args: { path: 'x', content: 'new' } });
  emit({ type: 'tool_execution_end', toolCallId: 'w', toolName: 'write', isError: false, result: { content: [] } });
  await expect.poll(() => requests).toBe(2);
});

it('automatically loads successive older pages until short history fills the viewport', async () => {
  let requests = 0;
  let inFlight = 0;
  let maximumInFlight = 0;
  const { area, host } = await mount({ shortHistory: true, olderResponse: async () => {
    requests++;
    inFlight++;
    maximumInFlight = Math.max(maximumInFlight, inFlight);
    await new Promise(resolve => setTimeout(resolve, 20));
    inFlight--;
    const first = requests === 1;
    return Response.json({ messages: first
      ? [{ id: 'tiny-user', role: 'user', content: 'Another short turn' }]
      : snapshot('older-fill').messages,
      page: { hasMore: true, beforeCursor: first ? 'next-page' : 'more-pages', startIndex: first ? 46 : 2, turnOffset: first ? 23 : 1 } });
  } });
  await expect.poll(() => host.textContent?.includes('History older 49')).toBe(true);
  await expect.poll(() => area.scrollHeight > area.clientHeight).toBe(true);
  expect(requests).toBe(2);
  expect(maximumInFlight).toBe(1);
  await new Promise(resolve => setTimeout(resolve, 100));
  expect(requests).toBe(2);
  await expect.poll(() => distance(area)).toBeLessThanOrEqual(2);
});

it('stops automatic viewport filling when there is no older history', async () => {
  let requests = 0;
  const { host } = await mount({ shortHistory: true, olderResponse: async () => {
    requests++;
    return Response.json({ messages: [{ id: 'first', role: 'user', content: 'First turn' }],
      page: { hasMore: false, startIndex: 0, turnOffset: 0 } });
  } });
  await expect.poll(() => host.textContent?.includes('First turn')).toBe(true);
  await new Promise(resolve => setTimeout(resolve, 100));
  expect(requests).toBe(1);
  expect(host.querySelector('.history-pagination')).toBeNull();
});

it('stops automatic viewport filling after an error and keeps manual retry available', async () => {
  let requests = 0;
  const { host } = await mount({ shortHistory: true, olderResponse: async () => {
    requests++;
    return requests === 1 ? Response.json({ error: 'Older history offline' }, { status: 503 })
      : Response.json({ messages: [{ id: 'retried', role: 'user', content: 'Loaded after retry' }],
        page: { hasMore: false, startIndex: 0, turnOffset: 0 } });
  } });
  await expect.poll(() => host.textContent?.includes('Older history offline')).toBe(true);
  await new Promise(resolve => setTimeout(resolve, 100));
  expect(requests).toBe(1);
  host.querySelector<HTMLButtonElement>('.history-pagination button')!.click();
  await expect.poll(() => host.textContent?.includes('Loaded after retry')).toBe(true);
  expect(requests).toBe(2);
});

it('keeps the transcript visible during compaction and shows an expandable summary', async () => {
  const { host, emit } = await mount();
  emit({ type: 'compaction_end', aborted: false, result: { summary: 'Summary' },
    compactionMessage: { id: 'compact-live', role: 'compactionSummary', summary: '**Saved context summary**' } });
  expect(host.textContent).toContain('History alpha 49');
  const marker = host.querySelector<HTMLDetailsElement>('.message-compaction')!;
  expect(marker).not.toBeNull();
  expect(marker.textContent).toContain('Earlier messages are preserved');
  expect(marker.open).toBe(false);
  marker.querySelector('summary')!.click();
  expect(marker.open).toBe(true);
  expect(marker.querySelector('strong')?.textContent).toBe('Saved context summary');
  emit({ type: 'compaction_end', aborted: false,
    compactionMessage: { id: 'compact-live', role: 'compactionSummary', summary: '**Saved context summary**' } });
  expect(host.querySelectorAll('.message-compaction')).toHaveLength(1);
});
