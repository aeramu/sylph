import express from 'express';
import type { Server } from 'node:http';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { SessionManager } from '../../../integrations/pi/sessionSdk.ts';

const fixture = vi.hoisted(() => ({
  branch: undefined as any[] | undefined,
  active: false,
  messages: Array.from({ length: 24 }, (_, turn) => [
    { role: 'user', timestamp: turn * 10, content: `Request ${turn}` },
    { role: 'assistant', timestamp: turn * 10 + 1, content: [{ type: 'text', text: `Reply ${turn}` }] },
  ]).flat(),
}));
vi.mock('../../../integrations/pi/runtime/runtimeManager.ts', () => {
  // Match AgentSessionRuntime: persistence belongs to session, not runtime.
  const runtime = () => ({ session: {
    messages: fixture.messages,
    isStreaming: false,
    sessionManager: {
      getBranch: () => fixture.branch ?? fixture.messages.map(message => ({ type: 'message', message })),
      getSessionName: () => undefined,
    },
  } });
  return {
    getActiveRuntime: () => fixture.active ? runtime() : undefined,
    getOrInitRuntime: vi.fn(async () => runtime()),
    getContextInfo: () => null,
    getSessionEventSequence: () => 50,
  };
});
vi.mock('../workspace/workspaceBindingRepository.ts', () => ({
  getSessionBinding: () => undefined,
}));

const { registerSessionRoutes } = await import('./sessionRoutes.ts');
let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  const router = express.Router();
  registerSessionRoutes(router);
  app.use(router);
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP server');
  base = `http://127.0.0.1:${address.port}/api/sessions/test`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

it('serves recent turns, pages backward, and preserves legacy full-history access', async () => {
  const recent = await (await fetch(`${base}?history=recent`)).json() as any;
  expect(recent.messages).toHaveLength(20);
  expect(recent).toMatchObject({ title: 'Request 0', eventSeq: 50, page: { hasMore: true, startIndex: 28, turnOffset: 14 } });
  const older = await (await fetch(`${base}/history?before=${encodeURIComponent(recent.page.beforeCursor)}`)).json() as any;
  expect(older.messages[0].historyIndex).toBe(8);
  expect(older.messages.at(-1).historyIndex).toBe(27);
  const full = await (await fetch(base)).json() as any;
  expect(full.messages).toHaveLength(48);
  expect(full.page).toBeUndefined();
});

it('serves changes separately and rejects invalid cursors and detail queries', async () => {
  const changes = await (await fetch(`${base}/changes`)).json() as any;
  expect(changes).toMatchObject({ revision: expect.any(String), session: { files: [], added: 0, deleted: 0 }, turns: [] });
  expect((await fetch(`${base}/changes?file=x&turn=invalid`)).status).toBe(400);
  expect((await fetch(`${base}/changes?file=x&revision=stale`)).status).toBe(409);
  expect((await fetch(`${base}/history?before=invalid`)).status).toBe(409);
  expect((await fetch(`${base}/history`)).status).toBe(400);
});

it.each([false, true])('loads and paginates compacted history using the SDK runtime shape (active=%s)', async (active) => {
  fixture.active = active;
  const manager = SessionManager.inMemory('/workspace');
  const originalMessages = fixture.messages;
  for (const message of originalMessages) manager.appendMessage(message as any);
  const kept = manager.getBranch().filter(entry => entry.type === 'message' && entry.message.role === 'user').at(-2)!;
  manager.appendCompaction('Summary of earlier work', kept.id, 100_000);
  fixture.branch = manager.getBranch();
  fixture.messages = manager.buildSessionContext().messages as any;
  try {
    const recent: any = await fetch(`${base}?history=recent`).then(response => response.json());
    expect(recent.title).toBe('Request 0');
    expect(recent.messages.at(-1)).toMatchObject({ role: 'compactionSummary', summary: 'Summary of earlier work' });
    const allMessages = [...recent.messages];
    let page = recent.page;
    while (page.hasMore) {
      const older: any = await fetch(`${base}/history?before=${encodeURIComponent(page.beforeCursor)}`)
        .then(response => response.json());
      allMessages.unshift(...older.messages);
      page = older.page;
    }
    expect(allMessages.filter(message => message.role === 'user').map(message => message.content))
      .toEqual(originalMessages.filter(message => message.role === 'user').map(message => message.content));
    expect(new Set(allMessages.map(message => message.id)).size).toBe(allMessages.length);
  } finally {
    fixture.messages = originalMessages;
    fixture.branch = undefined;
    fixture.active = false;
  }
});
