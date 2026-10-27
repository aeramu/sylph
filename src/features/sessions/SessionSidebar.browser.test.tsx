import { createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, expect, it, vi } from 'vitest';
import { listSessions } from './api';
import SessionSidebar from './SessionSidebar';

vi.mock('./api', () => ({
  listSessions: vi.fn(async () => ({ sessions: [], indexing: false })),
  deleteSession: vi.fn(),
  moveSessionToProject: vi.fn(),
  renameSession: vi.fn(),
}));
vi.mock('../projects/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../projects/api')>(),
  listProjects: vi.fn(async () => []),
}));

let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); document.body.innerHTML = ''; localStorage.clear(); vi.clearAllMocks(); });

it('loads sessions once on mount and refetches only when the refresh trigger changes', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const [refresh, setRefresh] = createSignal(0);
  const noop = () => {};
  dispose = render(() => <SessionSidebar
    refreshTrigger={refresh()} draftSessions={[]}
    onSelectSession={noop} onSelectProject={noop} onNewSession={noop}
    onSessionDetached={noop} onOpenSchedules={noop} onOpenSettings={noop} onToggleSidebar={noop}
  />, host);
  await vi.waitFor(() => expect(host.textContent).toContain('No chats yet'));
  expect(listSessions).toHaveBeenCalledTimes(1);
  setRefresh(1);
  await vi.waitFor(() => expect(listSessions).toHaveBeenCalledTimes(2));
});

it('refreshes metadata after background import notifications and shows import progress', async () => {
  vi.mocked(listSessions).mockResolvedValueOnce({ sessions: [], indexing: true });
  const host = document.createElement('div');
  document.body.append(host);
  const noop = () => {};
  dispose = render(() => <SessionSidebar refreshTrigger={0} draftSessions={[]}
    onSelectSession={noop} onSelectProject={noop} onNewSession={noop}
    onSessionDetached={noop} onOpenSchedules={noop} onOpenSettings={noop} onToggleSidebar={noop}/>, host);
  await vi.waitFor(() => expect(host.textContent).toContain('Importing existing chats'));
  expect(host.textContent).not.toContain('No chats yet');
  for (let i = 0; i < 10; i++) window.dispatchEvent(new Event('sylph:session-list-updated'));
  await vi.waitFor(() => expect(host.textContent).toContain('No chats yet'));
  expect(listSessions).toHaveBeenCalledTimes(2);
});
