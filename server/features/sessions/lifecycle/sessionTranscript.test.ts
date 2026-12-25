import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SessionManager } from '../../../integrations/pi/sessionSdk.ts';
import { latestCompactionMessage, readSessionTranscript } from './sessionTranscript.ts';
import { identifyHistoryMessage, paginateSessionHistory } from './sessionHistoryPage.ts';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function session() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sylph-transcript-'));
  roots.push(root);
  return SessionManager.create(root, path.join(root, 'sessions'));
}
function user(manager: SessionManager, text: string, timestamp: number) {
  return manager.appendMessage({ role: 'user', content: text, timestamp });
}
function assistant(manager: SessionManager, text: string, timestamp: number) {
  manager.appendMessage({ role: 'assistant', content: [{ type: 'text', text }], timestamp,
    api: 'openai-responses', provider: 'openai', model: 'test', stopReason: 'stop',
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
}

describe('visible session transcript', () => {
  it('reuses a projection only while the selected leaf is unchanged', () => {
    const manager = session();
    user(manager, 'First', 1);
    const second = user(manager, 'Second', 2);
    const first = readSessionTranscript(manager);
    expect(readSessionTranscript(manager)).toBe(first);
    const cursor = paginateSessionHistory(first, 's', { maxTurns: 1 }).page.beforeCursor;
    user(manager, 'Third', 3);
    expect(readSessionTranscript(manager)).not.toBe(first);
    expect(paginateSessionHistory(readSessionTranscript(manager), 's', { before: cursor }).messages).toHaveLength(1);
    manager.branch(second);
    expect(readSessionTranscript(manager)).toHaveLength(2);
  });
  it('preserves original turns, tool results and custom messages across repeated compactions and reopening', () => {
    const manager = session();
    user(manager, 'Original request', 1);
    assistant(manager, 'Original reply', 2);
    manager.appendMessage({ role: 'toolResult', toolCallId: 'call-1', toolName: 'bash',
      content: [{ type: 'text', text: 'Original output' }], isError: false, timestamp: 3 });
    manager.appendCustomMessageEntry('notice', 'Visible notice', true);
    const kept = user(manager, 'Next request', 4);
    assistant(manager, 'Next reply', 5);
    const firstCompaction = manager.appendCompaction('First summary', kept, 100_000);
    const newest = user(manager, 'Newest request', 6);
    assistant(manager, 'Newest reply', 7);
    const secondCompaction = manager.appendCompaction('Second summary', newest, 110_000);
    const transcript = readSessionTranscript(manager);
    expect(transcript.filter(m => m.role === 'user').map(m => m.content)).toEqual([
      'Original request', 'Next request', 'Newest request',
    ]);
    expect(transcript.find(m => m.role === 'toolResult')?.content[0].text).toBe('Original output');
    expect(transcript.find(m => m.role === 'custom')?.content).toBe('Visible notice');
    expect(transcript.filter(m => m.role === 'compactionSummary').map(m => m.id)).toEqual([firstCompaction, secondCompaction]);
    expect(transcript.at(-1)).toMatchObject({ id: secondCompaction, role: 'compactionSummary', summary: 'Second summary' });
    expect(latestCompactionMessage(manager)).toEqual(transcript.at(-1));
    expect(readSessionTranscript(SessionManager.open(manager.getSessionFile()!))).toEqual(transcript);
    expect(manager.buildSessionContext().messages.some(m => m.role === 'user' && m.content === 'Original request')).toBe(false);
  });

  it('only includes the selected branch, not abandoned messages or their compaction markers', () => {
    const manager = session();
    const original = user(manager, 'Original', 1);
    assistant(manager, 'Reply', 2);
    user(manager, 'Abandoned', 3);
    manager.appendCompaction('Abandoned summary', original, 100_000);
    manager.branch(original);
    assistant(manager, 'New branch reply', 4);
    expect(readSessionTranscript(manager).map(m => m.role)).toEqual(['user', 'assistant']);
    expect(readSessionTranscript(manager).some(m => m.content === 'Abandoned')).toBe(false);
    expect(latestCompactionMessage(manager)).toBeUndefined();
  });

  it('paginates through compaction boundaries without losing turns or invalidating the cursor', () => {
    const manager = session();
    let first = '';
    for (let turn = 0; turn < 24; turn++) {
      const id = user(manager, `Request ${turn}`, turn * 10);
      if (!turn) first = id;
      assistant(manager, `Reply ${turn}`, turn * 10 + 1);
      if (turn === 12) manager.appendCompaction('Older summary', id, 100_000);
    }
    const transcript = readSessionTranscript(manager);
    const recent = paginateSessionHistory(transcript, manager.getSessionId());
    manager.appendCompaction('New summary', first, 120_000);
    const older = paginateSessionHistory(readSessionTranscript(manager), manager.getSessionId(), {
      before: recent.page.beforeCursor!, maxTurns: 100,
    });
    expect([...older.messages, ...recent.messages]).toEqual(transcript.map((message, index) => identifyHistoryMessage(message, index, manager.getSessionId())));
    expect(older.page.hasMore).toBe(false);
  });

  it('retains in-flight messages without duplicating persisted or context-edited messages', () => {
    const manager = session();
    user(manager, 'Original request', 1);
    assistant(manager, 'Original reply', 2);
    const live = [
      { role: 'user', content: 'Context-only edit', timestamp: 1 },
      { role: 'assistant', content: [], timestamp: 2 },
      { role: 'user', content: 'In-flight request', timestamp: 3 },
      { role: 'assistant', content: [], timestamp: 4 },
    ];
    const transcript = readSessionTranscript(manager, live);
    expect(transcript).toHaveLength(4);
    expect(transcript[0].content).toBe('Original request');
    expect(transcript.slice(-2)).toEqual(live.slice(-2));
  });
});
