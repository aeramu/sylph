import { api } from '../../lib/api';
import type { SessionStatus } from '../../types';

export interface SessionInfo {
  id: string;
  name?: string;
  modified: string;
  created?: string;
  firstMessage: string;
  status?: SessionStatus;
  projectId?: string;
  projectName?: string;
  workspaceKind?: 'directories' | 'scratch';
  directoryId?: string;
  directoryName?: string;
  sourcePath?: string;
  cwd?: string;
  branch?: string;
  directoryNames?: string[];
  worktree?: boolean;
  worktreeMissing?: boolean;
}

export async function listSessions(): Promise<{ sessions: SessionInfo[]; indexing: boolean }> {
  const data = await api<{ sessions?: SessionInfo[]; indexing?: boolean }>(`/api/sessions?t=${Date.now()}`, {
    cache: 'no-store',
    headers: { 'Cache-Control': 'no-cache' },
  });
  return { sessions: data.sessions || [], indexing: data.indexing === true };
}

export function deleteSession(id: string): Promise<{ success: boolean; branchesKept?: string[] }> {
  return api(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function renameSession(id: string, name: string): Promise<{ success: boolean; name: string }> {
  return api(`/api/sessions/${encodeURIComponent(id)}/name`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

export function moveSessionToProject(id: string, projectId?: string): Promise<{ success: boolean; projectId?: string; projectName?: string }> {
  return api(`/api/sessions/${encodeURIComponent(id)}/project`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: projectId || null }),
  });
}
