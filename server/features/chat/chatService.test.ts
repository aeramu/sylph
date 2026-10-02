import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectRuntimeEvent } from '../../integrations/pi/runtime/runtimeEventAdapter.ts';
import { consumePendingUserMessage, getPendingUserMessages, clearPendingUserMessages } from '../../integrations/pi/runtime/pendingUserMessages.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sylph-chat-files-test-'));
const runtime = { session: {
  sessionId: 'session', cwd: root, isStreaming: false, model: { provider: 'openai-codex', api: 'openai-codex-responses', input: ['text', 'image'] },
  prompt: vi.fn((_text: string, options: any) => { runtime.session.isStreaming = true; options.preflightResult(true); return new Promise<void>(() => {}); }),
  steer: vi.fn(async () => {}),
} };
vi.mock('../../integrations/pi/runtime/runtimeManager.ts', () => ({ getOrInitRuntime: vi.fn(async () => runtime), touchRuntime: vi.fn(), rollbackNewWorktreeSession: vi.fn() }));
vi.mock('../sessions/scratch/sessionScratch.ts', () => ({ ensureSessionScratch: () => root }));
vi.mock('../projects/projectRepository.ts', () => ({ getProjects: () => [], getProjectById: () => undefined, projectAtDirectory: vi.fn() }));
vi.mock('../sessions/workspace/workspaceBindingRepository.ts', () => ({ getSessionBinding: () => ({ workspaceKind: 'scratch', cwd: root, permissionMode: 'safe' }) }));
vi.mock('../filesystem/mentionService.ts', () => ({ resolveMentionsInPrompt: vi.fn(async (_project, prompt) => prompt) }));
const { sendChat } = await import('./chatService.ts');
const { getOrInitRuntime } = await import('../../integrations/pi/runtime/runtimeManager.ts');
const file = { name: 'notes.txt', mimeType: 'text/plain', size: 5, data: Buffer.from('Hello').toString('base64') };

beforeEach(() => {
  runtime.session.isStreaming = false;
  clearPendingUserMessages(runtime.session);
  vi.clearAllMocks();
  runtime.session.prompt.mockImplementation((_text: string, options: any) => { runtime.session.isStreaming = true; options.preflightResult(true); return new Promise<void>(() => {}); });
  for (const entry of fs.readdirSync(root)) fs.rmSync(path.join(root, entry), { recursive: true, force: true });
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('chat file submission', () => {
  it('accepts file-only new chats and persists attachment metadata on the accepted message', async () => {
    const result = await sendChat({ prompt: '', files: [file], displayText: '', clientMessageId: 'client' });
    expect(result).toMatchObject({ success: true, sessionId: 'session' });
    expect(runtime.session.prompt).toHaveBeenCalledWith(expect.stringContaining('Hello'), expect.anything());
    const pending = getPendingUserMessages(runtime.session)[0];
    expect(pending.files?.[0]).toMatchObject({ name: 'notes.txt', delivery: 'text', url: expect.stringContaining('/attachments/') });
    const event: any = { type: 'message_start', message: { role: 'user', content: 'expanded' } };
    projectRuntimeEvent(event, runtime.session);
    expect(JSON.parse(JSON.stringify(event.message))).toMatchObject({ clientMessageId: 'client', displayText: '', files: pending.files });
  });
  it('queues files during streaming with metadata preserved for reconnect', async () => {
    runtime.session.isStreaming = true;
    await expect(sendChat({ sessionId: 'session', prompt: '', files: [file], clientMessageId: 'steer', displayText: '' })).resolves.toMatchObject({ steered: true });
    expect(runtime.session.steer).toHaveBeenCalledWith(expect.stringContaining('Hello'), undefined);
    expect(consumePendingUserMessage(runtime.session)).toMatchObject({ steered: true, files: [expect.objectContaining({ name: 'notes.txt' })] });
  });
  it('validates files before allocating a runtime', async () => {
    await expect(sendChat({ prompt: 'hello', files: [{ ...file, size: 99 }] })).rejects.toThrow(/size does not match/);
    expect(getOrInitRuntime).not.toHaveBeenCalled();
  });
  it('removes uploaded originals if prompt preflight fails', async () => {
    runtime.session.prompt.mockRejectedValueOnce(new Error('No API key'));
    await expect(sendChat({ sessionId: 'session', prompt: 'hello', files: [file] })).rejects.toThrow('No API key');
    expect(fs.readdirSync(path.join(root, 'attachments'))).toEqual([]);
    expect(getPendingUserMessages(runtime.session)).toEqual([]);
  });
});
