import { api } from '../../lib/api';
import type { SessionChanges } from '../../../shared/sessionChanges.ts';
import type { FileDiff } from '../../../shared/sessionDiff.ts';
import type { FileAttachmentUpload } from '../../../shared/attachments';
import type { BackgroundJobInfo, ContextInfo, ThinkingLevel, PermissionMode, ProjectInfo } from '../../types';

export interface GitBranchOption { name: string; current: boolean; remote: boolean }
export interface DirectorySuggestion { name: string; path: string }
export interface SessionDirectoryInfo {
  directoryId: string;
  name: string;
  sourcePath?: string;
  path: string;
  branch?: string;
  baseBranch?: string;
  worktreeRoot?: string;
}
export interface SessionBindingInfo {
  workspaceKind?: 'directories' | 'scratch';
  cwd: string;
  directoryId?: string;
  directories?: SessionDirectoryInfo[];
  branch?: string;
  baseBranch?: string;
  worktree?: boolean;
  worktreeMissing?: boolean;
  permissionMode?: PermissionMode;
}

export interface HistoryPage {
  hasMore: boolean;
  beforeCursor?: string;
  startIndex: number;
  turnOffset: number;
}
export interface SessionHistoryPage { messages: unknown[]; page: HistoryPage }

export interface SessionSnapshot {
  modelId?: string;
  thinkingLevel?: ThinkingLevel;
  messages?: unknown[];
  page?: HistoryPage;
  title?: string;
  name?: string;
  context?: ContextInfo;
  binding?: SessionBindingInfo;
  statuses?: Record<string, string>;
  eventSeq?: number;
  isStreaming?: boolean;
  pendingUiRequests?: any[];
  pendingArtifactRequest?: { id: string; path: string };
  streamingMessage?: unknown;
  pendingUserMessages?: unknown[];
  activeToolCallIds?: string[];
}

export interface SendChatInput {
  prompt: string;
  mentionText: string;
  sessionId?: string;
  projectId?: string;
  directoryId?: string;
  standalonePath?: string;
  modelId?: string;
  thinkingLevel: string;
  permissionMode?: PermissionMode;
  images?: unknown[];
  files?: FileAttachmentUpload[];
  useWorktree: boolean;
  baseBranches?: Record<string, string>;
  clientMessageId: string;
  displayText: string;
}

export interface BackgroundJobLogResult {
  job: BackgroundJobInfo;
  text: string;
  bytesRead: number;
  totalBytes: number;
  truncated: boolean;
}

export interface SendChatResult {
  sessionId: string;
  /** True when the agent was mid-run and the message was queued as steering input. */
  steered?: boolean;
  workspaceKind?: 'directories' | 'scratch';
  projectId?: string;
  directoryId?: string;
  branch?: string;
  worktree?: boolean;
  permissionMode: PermissionMode;
}

export async function listProjects(): Promise<ProjectInfo[]> {
  const data = await api<{ projects?: ProjectInfo[] }>('/api/projects');
  return data.projects || [];
}

export async function listDirectories(value: string, signal?: AbortSignal) {
  const query = value.trim() ? `?path=${encodeURIComponent(value.trim())}` : '';
  return api<{ directories?: DirectorySuggestion[]; currentPath?: string; createCandidate?: DirectorySuggestion & { parentPath: string } }>(`/api/fs/list${query}`, { signal });
}

export async function createDirectory(parentPath: string, name: string): Promise<DirectorySuggestion> {
  const data = await api<{ directory: DirectorySuggestion }>('/api/fs/directories', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ parentPath, name }),
  });
  return data.directory;
}

export async function listBranches(projectId: string, directoryId: string): Promise<GitBranchOption[]> {
  const query = new URLSearchParams({ directoryId });
  const data = await api<{ branches?: GitBranchOption[] }>(`/api/projects/${encodeURIComponent(projectId)}/git/branches?${query}`, { cache: 'no-store' });
  return data.branches || [];
}

export async function listCommands() {
  const data = await api<{ commands?: Array<{ name: string; source: string; description?: string }> }>('/api/commands');
  return data.commands || [];
}

export function getSession(sessionId: string): Promise<SessionSnapshot> {
  return api(`/api/sessions/${encodeURIComponent(sessionId)}?history=recent`);
}

export function getOlderHistory(sessionId: string, before: string): Promise<SessionHistoryPage> {
  return api(`/api/sessions/${encodeURIComponent(sessionId)}/history?before=${encodeURIComponent(before)}`);
}

export function getSessionChanges(sessionId: string): Promise<SessionChanges> {
  return api(`/api/sessions/${encodeURIComponent(sessionId)}/changes`, { cache: 'no-store' });
}

export function getSessionChangeFile(sessionId: string, file: string, revision: string, turn?: number): Promise<{ revision: string; file: FileDiff | null }> {
  const query = new URLSearchParams({ file, revision });
  if (turn !== undefined) query.set('turn', String(turn));
  return api(`/api/sessions/${encodeURIComponent(sessionId)}/changes?${query}`, { cache: 'no-store' });
}

export function getBackgroundJobLogs(sessionId: string, jobId: string, maxBytes = 20 * 1024): Promise<BackgroundJobLogResult> {
  const query = new URLSearchParams({ maxBytes: String(maxBytes) });
  return api(`/api/sessions/${encodeURIComponent(sessionId)}/background-jobs/${encodeURIComponent(jobId)}/logs?${query}`, { cache: 'no-store' });
}

export function respondToUi(sessionId: string, response: unknown): Promise<void> {
  return api(`/api/sessions/${encodeURIComponent(sessionId)}/ui-response`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(response),
  });
}

export function acknowledgeArtifact(sessionId: string, id: string): Promise<void> {
  return api(`/api/sessions/${encodeURIComponent(sessionId)}/artifact-response`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
  });
}

export function sendChat(input: SendChatInput): Promise<SendChatResult> {
  return api('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
}

export function abortSession(sessionId: string): Promise<void> {
  return api(`/api/sessions/${encodeURIComponent(sessionId)}/abort`, { method: 'POST' });
}

export function setSessionPermissionMode(sessionId: string, permissionMode: PermissionMode): Promise<{ permissionMode: PermissionMode }> {
  return api(`/api/sessions/${encodeURIComponent(sessionId)}/permission-mode`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ permissionMode }),
  });
}

export function recreateWorktree(sessionId: string): Promise<void> {
  return api(`/api/sessions/${encodeURIComponent(sessionId)}/worktree/recreate`, { method: 'POST' });
}

export function removeWorktree(sessionId: string, confirmUnmerged = false): Promise<void> {
  const query = confirmUnmerged ? '?confirmUnmerged=true' : '';
  return api(`/api/sessions/${encodeURIComponent(sessionId)}/worktree${query}`, { method: 'DELETE' });
}

export async function listAttachFolderBranches(sessionId: string, folderPath: string): Promise<GitBranchOption[]> {
  const data = await api<{ branches?: GitBranchOption[] }>(`/api/sessions/${encodeURIComponent(sessionId)}/folders/branches`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: folderPath }),
  });
  return data.branches || [];
}

export function attachFolder(sessionId: string, input: { path: string; name?: string; baseBranch?: string }): Promise<{ binding: SessionBindingInfo; directory: SessionDirectoryInfo }> {
  return api(`/api/sessions/${encodeURIComponent(sessionId)}/folders`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
}

export function getSessionContextDetails(sessionId: string, signal?: AbortSignal): Promise<{ context: ContextInfo | null }> {
  return api(`/api/sessions/${encodeURIComponent(sessionId)}/context`, { signal, cache: 'no-store' });
}
