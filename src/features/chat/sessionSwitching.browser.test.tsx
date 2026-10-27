import { createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, expect, it, vi } from 'vitest';
import ChatInterface from './ChatInterface';
import { addReviewComment, getReviewComments, removeReviewComments } from '../../lib/reviewComments';
vi.mock('../composer/Composer', () => ({ default: (props: any) => <>
  <button onClick={() => props.onSubmit('Send from alpha', [], props.reviewComments)}>Send alpha</button>
  <button onClick={() => props.onSelectThinkingLevel('high')}>Change effort</button>
</> }));
vi.mock('./components/ChatRightPanel', () => ({ default: () => null }));
let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); document.body.innerHTML = ''; vi.unstubAllGlobals(); });
const snapshot = (id: string) => ({ modelId: 'test/model', messages: [{ id, role: 'user', content: `History ${id}` }], binding: { cwd: `/workspace/${id}`, permissionMode: 'safe' } });
const tick = () => new Promise(resolve => setTimeout(resolve, 30));
function mount(route: (path: string, init?: RequestInit) => Promise<Response> | undefined) {
  vi.stubGlobal('EventSource', class { close() {} });
  vi.stubGlobal('fetch', vi.fn((input: string, init?: RequestInit) => {
    const path = new URL(input, location.origin).pathname;
    const custom = route(path, init); if (custom) return custom;
    const session = path.match(/^\/api\/sessions\/([^/]+)$/);
    return Promise.resolve(Response.json(session ? snapshot(session[1]) : path === '/api/models' ? { models: [{ id: 'model', provider: 'test', value: 'test/model', name: 'Test' }] } : path === '/api/projects' ? { projects: [] } : {}));
  }));
  const [id, setId] = createSignal('alpha');
  const host = document.createElement('div'); document.body.append(host);
  dispose = render(() => <ChatInterface activeSessionId={id()} onSessionCreated={sessionId => setId(sessionId)} onLogin={() => {}} />, host);
  return { host, setId };
}
it('does not show a failed load from the old session inside the new session', async () => {
  let failAlpha!: (response: Response) => void;
  const alpha = new Promise<Response>(resolve => { failAlpha = resolve; });
  const { host, setId } = mount(path => path === '/api/sessions/alpha' ? alpha : undefined);
  await tick(); setId('beta');
  await expect.poll(() => host.textContent).toContain('History beta');
  failAlpha(Response.json({ error: 'Old alpha unavailable' }, { status: 500 }));
  await tick();
  expect(host.textContent).not.toContain('Could not load this conversation');
});
it('does not add the old session send error to the new session', async () => {
  let failSend!: (response: Response) => void;
  const send = new Promise<Response>(resolve => { failSend = resolve; });
  const { host, setId } = mount(path => path === '/api/chat' ? send : undefined);
  await expect.poll(() => host.textContent).toContain('History alpha');
  (Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Send alpha')!).click();
  await tick(); setId('beta');
  await expect.poll(() => host.textContent).toContain('History beta');
  failSend(Response.json({ error: 'Alpha send failed' }, { status: 500 }));
  await tick();
  expect(host.textContent).not.toContain('Alpha send failed');
  setId('alpha');
  await expect.poll(() => host.textContent).toContain('Alpha send failed');
});

it('does not switch back to alpha when its send finishes after selecting beta', async () => {
  let completeSend!: (response: Response) => void;
  const send = new Promise<Response>(resolve => { completeSend = resolve; });
  const { host, setId } = mount(path => path === '/api/chat' ? send : undefined);
  await expect.poll(() => host.textContent).toContain('History alpha');
  (Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Send alpha')!).click();
  await tick(); setId('beta');
  await expect.poll(() => host.textContent).toContain('History beta');
  completeSend(Response.json({ sessionId: 'alpha', permissionMode: 'safe' }));
  await tick();
  expect(host.textContent).toContain('History beta');
});

it('shows loading and retry states instead of the new-chat setup', async () => {
  let fail!: (response: Response) => void;
  let first = true;
  const pending = new Promise<Response>(resolve => { fail = resolve; });
  const { host } = mount(path => {
    if (path !== '/api/sessions/alpha' || !first) return;
    first = false;
    return pending;
  });
  await expect.poll(() => host.textContent).toContain('Loading conversation');
  fail(Response.json({ error: 'Unavailable' }, { status: 500 }));
  await expect.poll(() => host.textContent).toContain('Could not load this conversation');
  (Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Retry')!).click();
  await expect.poll(() => host.textContent).toContain('History alpha');
  expect(host.textContent).not.toContain('Could not load');
});

it('does not apply a stale successful history response after switching', async () => {
  let complete!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { complete = resolve; });
  const { host, setId } = mount(path => path === '/api/sessions/alpha' ? pending : undefined);
  await tick();
  setId('beta');
  await expect.poll(() => host.textContent).toContain('History beta');
  complete(Response.json(snapshot('alpha')));
  await tick();
  expect(host.textContent).toContain('History beta');
  expect(host.textContent).not.toContain('History alpha');
});

it('captures the submission session before waiting for a preference save', async () => {
  let finishSave!: (response: Response) => void;
  const save = new Promise<Response>(resolve => { finishSave = resolve; });
  let sent: Record<string, unknown> | undefined;
  const { host, setId } = mount((path, init) => {
    if (path === '/api/sessions/alpha/model') return save;
    if (path === '/api/chat') {
      sent = JSON.parse(init!.body as string);
      return Promise.resolve(Response.json({ sessionId: 'alpha', permissionMode: 'safe' }));
    }
  });
  await expect.poll(() => host.textContent).toContain('History alpha');
  (Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Change effort')!).click();
  (Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Send alpha')!).click();
  setId('beta');
  await expect.poll(() => host.textContent).toContain('History beta');
  expect(sent).toBeUndefined();
  finishSave(Response.json({ modelId: 'test/model', thinkingLevel: 'high' }));
  await expect.poll(() => sent?.sessionId).toBe('alpha');
  expect(sent?.thinkingLevel).toBe('high');
  expect(host.textContent).toContain('History beta');
});

it('clears submitted review comments only in the originating draft', async () => {
  let finishSend!: (response: Response) => void;
  const send = new Promise<Response>(resolve => { finishSend = resolve; });
  const comment = { surface: 'artifact' as const, path: 'report.md', quote: 'quote', comment: 'Please expand' };
  const alpha = addReviewComment('alpha', comment);
  const beta = addReviewComment('beta', comment);
  try {
    const { host, setId } = mount(path => path === '/api/chat' ? send : undefined);
    await expect.poll(() => host.textContent).toContain('History alpha');
    (Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Send alpha')!).click();
    await tick();
    setId('beta');
    await expect.poll(() => host.textContent).toContain('History beta');
    finishSend(Response.json({ sessionId: 'alpha', permissionMode: 'safe' }));
    await expect.poll(() => getReviewComments('alpha')).toEqual([]);
    expect(getReviewComments('beta')).toEqual(beta);
  } finally {
    removeReviewComments('alpha', alpha.map(value => value.id));
    removeReviewComments('beta', beta.map(value => value.id));
  }
});
