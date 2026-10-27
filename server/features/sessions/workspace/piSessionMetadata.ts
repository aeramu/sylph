import fs from "fs";
import { piSessionHistory } from "../../../integrations/pi/sessionHistoryAdapter.ts";
import { normalizePermissionMode, type PermissionMode } from "../../permissions/permissionTypes.ts";
import type { SessionHistoryHandle } from "../lifecycle/sessionHistoryPort.ts";
import type { SessionBinding, SessionDirectoryBinding } from "./workspaceTypes.ts";
import { getSessionBinding, getSessionBindings, saveSessionBinding } from "./workspaceBindingRepository.ts";

export const SYLPH_WORKSPACE_ENTRY_TYPE = "sylph.workspace";
export const SYLPH_WORKSPACE_METADATA_VERSION = 1;

export interface SylphWorkspaceMetadata {
  version: 1;
  workspaceKind?: "directories" | "scratch";
  projectId?: string;
  directoryId?: string;
  cwd: string;
  directories?: SessionDirectoryBinding[];
  branch?: string;
  baseBranch?: string;
  worktree?: boolean;
  managedWorktreeRoot?: string;
  permissionMode?: PermissionMode;
}

function validDirectory(value: unknown): value is SessionDirectoryBinding {
  if (!value || typeof value !== "object") return false;
  const directory = value as Record<string, unknown>;
  return typeof directory.directoryId === "string"
    && typeof directory.name === "string"
    && (directory.sourcePath === undefined || typeof directory.sourcePath === "string")
    && typeof directory.path === "string"
    && (directory.branch === undefined || typeof directory.branch === "string")
    && (directory.baseBranch === undefined || typeof directory.baseBranch === "string")
    && (directory.worktreeRoot === undefined || typeof directory.worktreeRoot === "string");
}

export function parseWorkspaceMetadata(value: unknown): SylphWorkspaceMetadata | undefined {
  if (!value || typeof value !== "object") return undefined;
  const metadata = value as Record<string, unknown>;
  if (metadata.version !== SYLPH_WORKSPACE_METADATA_VERSION
    || (metadata.workspaceKind !== undefined && metadata.workspaceKind !== "directories" && metadata.workspaceKind !== "scratch")
    || (metadata.projectId !== undefined && typeof metadata.projectId !== "string")
    || typeof metadata.cwd !== "string"
    || (metadata.directoryId !== undefined && typeof metadata.directoryId !== "string")
    || (metadata.directories !== undefined && (!Array.isArray(metadata.directories) || !metadata.directories.every(validDirectory)))
    || (metadata.branch !== undefined && typeof metadata.branch !== "string")
    || (metadata.baseBranch !== undefined && typeof metadata.baseBranch !== "string")
    || (metadata.worktree !== undefined && typeof metadata.worktree !== "boolean")
    || (metadata.managedWorktreeRoot !== undefined && typeof metadata.managedWorktreeRoot !== "string")
    || (metadata.permissionMode !== undefined && !normalizePermissionMode(metadata.permissionMode))) return undefined;
  return { ...metadata, permissionMode: normalizePermissionMode(metadata.permissionMode) } as unknown as SylphWorkspaceMetadata;
}

export function workspaceMetadataFromBinding(binding: SessionBinding): SylphWorkspaceMetadata {
  return {
    version: SYLPH_WORKSPACE_METADATA_VERSION,
    ...(binding.workspaceKind ? { workspaceKind: binding.workspaceKind } : {}),
    ...(binding.projectId ? { projectId: binding.projectId } : {}),
    ...(binding.directoryId ? { directoryId: binding.directoryId } : {}),
    cwd: binding.cwd,
    ...(binding.directories?.length ? { directories: binding.directories } : {}),
    ...(binding.branch ? { branch: binding.branch } : {}),
    ...(binding.baseBranch ? { baseBranch: binding.baseBranch } : {}),
    ...(binding.worktree !== undefined ? { worktree: binding.worktree } : {}),
    ...(binding.managedWorktreeRoot ? { managedWorktreeRoot: binding.managedWorktreeRoot } : {}),
    ...(binding.permissionMode ? { permissionMode: binding.permissionMode } : {}),
  };
}

export function appendWorkspaceMetadata(sessionManager: SessionHistoryHandle, binding: SessionBinding) {
  return sessionManager.appendCustomEntry(SYLPH_WORKSPACE_ENTRY_TYPE, workspaceMetadataFromBinding(binding));
}

/** Return the latest valid Sylph workspace entry; Pi sessions are append-only. */
export function getWorkspaceMetadata(sessionManager: Pick<SessionHistoryHandle, "getEntries">): SylphWorkspaceMetadata | undefined {
  const entries = sessionManager.getEntries();
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry.type !== "custom" || entry.customType !== SYLPH_WORKSPACE_ENTRY_TYPE) continue;
    const metadata = parseWorkspaceMetadata(entry.data);
    if (metadata) return metadata;
  }
  return undefined;
}

/**
 * Make embedded Pi metadata authoritative while retaining index-only fields
 * that do not belong in the portable session (sessionFile and approvals).
 */
export function reconcileSessionBinding(sessionManager: Pick<SessionHistoryHandle, "getSessionId" | "getEntries" | "getSessionFile">, sessionFile = sessionManager.getSessionFile?.()): SessionBinding | undefined {
  const metadata = getWorkspaceMetadata(sessionManager);
  if (!metadata) return getSessionBinding(sessionManager.getSessionId());
  const existing = getSessionBinding(sessionManager.getSessionId());
  const binding: SessionBinding = {
    sessionId: sessionManager.getSessionId(),
    ...(metadata.workspaceKind ? { workspaceKind: metadata.workspaceKind } : {}),
    ...(metadata.projectId ? { projectId: metadata.projectId } : {}),
    ...(metadata.directoryId ? { directoryId: metadata.directoryId } : {}),
    cwd: metadata.cwd,
    ...(metadata.directories?.length ? { directories: metadata.directories } : {}),
    ...(sessionFile ? { sessionFile } : existing?.sessionFile ? { sessionFile: existing.sessionFile } : {}),
    ...(metadata.branch ? { branch: metadata.branch } : {}),
    ...(metadata.baseBranch ? { baseBranch: metadata.baseBranch } : {}),
    ...(metadata.worktree !== undefined ? { worktree: metadata.worktree } : {}),
    ...(metadata.managedWorktreeRoot ? { managedWorktreeRoot: metadata.managedWorktreeRoot } : {}),
    ...(metadata.permissionMode ? { permissionMode: metadata.permissionMode } : {}),
    ...(existing?.permissionApprovals?.length ? { permissionApprovals: existing.permissionApprovals } : {}),
  };
  if (JSON.stringify(existing) !== JSON.stringify(binding)) saveSessionBinding(binding);
  return binding;
}

let recoveryPromise: Promise<void> | undefined;

async function recoverBindingIndex() {
  const sessions = await piSessionHistory.listAll();
  for (const session of sessions) {
    if (!fs.existsSync(session.path)) continue;
    try {
      const manager = piSessionHistory.open(session.path);
      if (getWorkspaceMetadata(manager)) reconcileSessionBinding(manager, session.path);
    } catch { /* one malformed/unreadable Pi session must not hide the rest */ }
  }
}

/**
 * Rebuild or repair the binding index from Pi session files. Custom entries
 * are not exposed by SessionManager.list(), so scan all Pi sessions once per
 * server process and use the repaired index for subsequent project listings.
 */
export async function recoverSessionBindingsFromPi(projectId?: string): Promise<SessionBinding[]> {
  let bindings = getSessionBindings();
  // The binding file is the hot index maintained on every Sylph mutation.
  // Rebuilding it requires parsing every Pi JSONL session, so only pay that
  // recovery cost when the index is actually absent/empty. Individual stale
  // entries are still reconciled lazily when their session is resumed.
  if (bindings.length === 0) {
    if (!recoveryPromise) {
      recoveryPromise = recoverBindingIndex().catch((error) => {
        recoveryPromise = undefined;
        throw error;
      });
    }
    await recoveryPromise;
    bindings = getSessionBindings();
  }
  return projectId ? bindings.filter((binding) => binding.projectId === projectId) : bindings;
}
