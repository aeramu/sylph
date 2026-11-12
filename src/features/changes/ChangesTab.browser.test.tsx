import { createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, expect, it, vi } from 'vitest';
import ChangesTab from './ChangesTab';
let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

it('fetches file blocks only on expansion and refetches when the revision changes', async () => {
  const fetch = vi.fn(async (_input: RequestInfo | URL) => Response.json({ revision: 'r', file: { path: 'x', added: 1, deleted: 1,
    blocks: [{ oldText: 'before', newText: 'after', added: 1, deleted: 1 }] } }));
  vi.stubGlobal('fetch', fetch);
  const host = document.createElement('div'); document.body.append(host);
  const [revision, setRevision] = createSignal('r1');
  dispose = render(() => <ChangesTab sessionId="s" revision={revision()} turnFilter={2} onClearFilter={() => {}}
    diff={{ files: [{ path: 'x', added: 1, deleted: 1 }], added: 1, deleted: 1 }} />, host);
  expect(fetch).not.toHaveBeenCalled();
  host.querySelector<HTMLButtonElement>('.changes-file-header')!.click();
  await expect.poll(() => host.textContent?.includes('after')).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(String(fetch.mock.calls[0]?.[0])).toContain('file=x&revision=r1&turn=2');
  setRevision('r2');
  await expect.poll(() => fetch.mock.calls.length).toBe(2);
  expect(String(fetch.mock.calls[1]?.[0])).toContain('revision=r2');
});

it('shows a retryable file-detail error without hiding the summary', async () => {
  const fetch = vi.fn(async (_input: RequestInfo | URL) => Response.json({ error: 'Temporary failure' }, { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  const host = document.createElement('div'); document.body.append(host);
  dispose = render(() => <ChangesTab sessionId="s" revision="r1" turnFilter={null} onClearFilter={() => {}}
    diff={{ files: [{ path: 'x', added: 1, deleted: 1 }], added: 1, deleted: 1 }} />, host);
  host.querySelector<HTMLButtonElement>('.changes-file-header')!.click();
  await expect.poll(() => host.textContent?.includes('Temporary failure')).toBe(true);
  expect(host.textContent).toContain('1 file changed');
  host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click();
  await expect.poll(() => fetch.mock.calls.length).toBe(2);
});

it('requests a fresh summary when expanded details use a stale revision', async () => {
  vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL) => Response.json({ error: 'Changes updated' }, { status: 409 })));
  const refresh = vi.fn();
  const host = document.createElement('div'); document.body.append(host);
  dispose = render(() => <ChangesTab sessionId="s" revision="old" turnFilter={null} onClearFilter={() => {}} onRefreshSummary={refresh}
    diff={{ files: [{ path: 'x', added: 1, deleted: 1 }], added: 1, deleted: 1 }} />, host);
  host.querySelector<HTMLButtonElement>('.changes-file-header')!.click();
  await expect.poll(() => refresh.mock.calls.length).toBe(1);
  expect(host.textContent).toContain('Changes updated');
});
