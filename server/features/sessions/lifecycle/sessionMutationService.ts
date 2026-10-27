import { findAvailableModel, isSameModel } from "../../../integrations/pi/modelSelection.ts";
import { withSessionAdmission } from "../../chat/chatAdmission.ts";
import fs from "fs";
import path from "path";
import { SessionManager } from "../../../integrations/pi/sessionSdk.ts";
import { getProjectById } from "../../projects/projectRepository.ts";
import { appendWorkspaceMetadata, recoverSessionBindingsFromPi } from "../workspace/piSessionMetadata.ts";
import { deleteSessionBinding, getSessionBinding, saveSessionBinding } from "../workspace/workspaceBindingRepository.ts";
import type { SessionBinding } from "../workspace/workspaceTypes.ts";
import { removeSessionScratch } from "../scratch/sessionScratch.ts";
import { clearSessionArtifactRequest } from "../../artifacts/artifactPresentationRequests.ts";
import { hasManagedWorktrees } from "../workspace/sessionWorkspace.ts";
import { disposeRuntime, getOrInitRuntime, getSettledRuntime } from "../../../integrations/pi/runtime/runtimeManager.ts";
import { badRequest, conflict, notFound } from "../../../platform/http/errors.ts";
import { isPermissionMode } from "../../permissions/permissionTypes.ts";
import { removeSessionWorktrees } from "../worktrees/worktreeService.ts";
import {
  hasRunningBackgroundJobs, removeBackgroundJobsForSession,
} from "../../backgroundJobs/backgroundJobService.ts";
import { indexLoadedSession, recordSessionName } from "./sessionSummaryService.ts";
import { getSessionSummaryRepository } from "./sessionSummaryRepository.ts";
import { noteManagedSessionFile } from "../../../integrations/pi/sessionSummaryIndex.ts";
import { findStoredSession } from "./sessionRepository.ts";

async function resolveSessionBinding(sessionId: string): Promise<{ binding: SessionBinding; manager?: SessionManager }> {
  const existing = getSessionBinding(sessionId);
  const manager = await findStoredSession(sessionId, existing);
  if (existing) return { binding: existing, manager };
  if (!manager) notFound("Session not found");
  const cwd = manager.getCwd?.() || process.cwd();
  return {
    manager,
    binding: {
      sessionId,
      workspaceKind: "directories",
      directoryId: "root",
      cwd,
      directories: [{ directoryId: "root", name: path.basename(cwd) || "workspace", sourcePath: cwd, path: cwd }],
      sessionFile: manager.getSessionFile?.(),
      worktree: false,
    },
  };
}

export interface SessionMutationDependencies {
  recover?: typeof recoverSessionBindingsFromPi;
  getRuntime?: typeof getSettledRuntime;
  dispose?: typeof disposeRuntime;
  removeWorktrees?: typeof removeSessionWorktrees;
  hasRunningBackgroundJobs?: typeof hasRunningBackgroundJobs;
  removeBackgroundJobs?: typeof removeBackgroundJobsForSession;
}

const MAX_SESSION_NAME_LENGTH = 120;

/** Set the user-defined display name stored in the append-only session history. */
export async function renameSession(
  sessionId: string,
  requestedName: unknown,
  dependencies: SessionMutationDependencies = {},
) {
  if (typeof requestedName !== "string") badRequest("name is required");
  const name = requestedName.replace(/[\r\n]+/g, " ").trim();
  if (!name) badRequest("Session name is required");
  if (name.length > MAX_SESSION_NAME_LENGTH) badRequest(`Session name must be ${MAX_SESSION_NAME_LENGTH} characters or fewer`);

  await (dependencies.recover ?? recoverSessionBindingsFromPi)();
  const binding = getSessionBinding(sessionId);
  const runtime = await (dependencies.getRuntime ?? getSettledRuntime)(sessionId);
  const manager = runtime?.session?.sessionManager ?? await findStoredSession(sessionId, binding);
  if (!manager && !runtime?.session) notFound("Session not found");

  // Use the live session when present so its in-memory tree and SSE subscribers
  // see the metadata change. Detached histories can safely append it directly.
  if (manager && !getSessionSummaryRepository().read().sessions[sessionId]) indexLoadedSession(manager);
  if (runtime?.session?.setSessionName) runtime.session.setSessionName(name);
  else manager!.appendSessionInfo(name);
  recordSessionName(sessionId, name);
  const file = manager?.getSessionFile?.();
  if (file) await noteManagedSessionFile(sessionId, file);
  return { success: true as const, name };
}

/** Change this chat's permission strictness and rebuild its idle runtime. */
export async function setSessionPermissionMode(
  sessionId: string,
  requestedMode: unknown,
  dependencies: SessionMutationDependencies = {},
) {
  if (!isPermissionMode(requestedMode)) badRequest("permissionMode must be read-only, safe, ai, or relaxed");
  await (dependencies.recover ?? recoverSessionBindingsFromPi)();
  const { binding, manager } = await resolveSessionBinding(sessionId);
  const runtime = await (dependencies.getRuntime ?? getSettledRuntime)(sessionId);
  if (runtime?.session?.isStreaming) conflict("Stop the session before changing permission mode");
  if (binding.permissionMode === requestedMode) return { success: true as const, permissionMode: requestedMode };

  const updated: SessionBinding = { ...binding, permissionMode: requestedMode };
  if (manager) appendWorkspaceMetadata(manager, updated);
  saveSessionBinding(updated);
  // The next session access rebuilds the runtime with the new policy. Avoid
  // eagerly initializing a model runtime merely for a settings change.
  (dependencies.dispose ?? disposeRuntime)(sessionId, "permission mode changed");
  return { success: true as const, permissionMode: requestedMode };
}

/** Reassign the organizational project for a session without changing its workspace roots. */
export async function moveSessionToProject(
  sessionId: string,
  requestedProjectId: unknown,
  dependencies: SessionMutationDependencies = {},
) {
  if (requestedProjectId !== null && requestedProjectId !== undefined && typeof requestedProjectId !== "string") {
    badRequest("projectId must be a string or null");
  }
  const projectId = typeof requestedProjectId === "string" && requestedProjectId ? requestedProjectId : undefined;
  const project = projectId ? getProjectById(projectId) : undefined;
  if (projectId && !project) notFound("Project not found");

  await (dependencies.recover ?? recoverSessionBindingsFromPi)();
  const { binding, manager } = await resolveSessionBinding(sessionId);
  const runtime = await (dependencies.getRuntime ?? getSettledRuntime)(sessionId);
  if (runtime?.session?.isStreaming) conflict("Stop the session before moving it");
  if (binding.projectId === projectId) return { success: true, projectId, projectName: project?.name };

  const updated = { ...binding, projectId };
  // Rebuild permission roots and project context on the next turn.
  (dependencies.dispose ?? disposeRuntime)(sessionId, "session moved to another project");
  if (manager) appendWorkspaceMetadata(manager, updated);
  saveSessionBinding(updated);
  return { success: true, projectId, projectName: project?.name };
}

/** Permanently remove chat history. Clean managed worktrees are removed, while their branches are retained. */
export async function deleteSession(sessionId: string, dependencies: SessionMutationDependencies = {}) {
  await (dependencies.recover ?? recoverSessionBindingsFromPi)();
  const binding = getSessionBinding(sessionId);
  const manager = await findStoredSession(sessionId, binding);
  if (!binding && !manager) notFound("Session not found");

  const runtime = await (dependencies.getRuntime ?? getSettledRuntime)(sessionId);
  if (runtime?.session?.isStreaming) conflict("Stop the session before deleting it");
  if ((dependencies.hasRunningBackgroundJobs ?? hasRunningBackgroundJobs)(sessionId)) {
    conflict("Stop background jobs before deleting the session");
  }

  let branchesKept: Array<string | undefined> = [];
  if (binding && hasManagedWorktrees(binding)) {
    const result = await (dependencies.removeWorktrees ?? removeSessionWorktrees)(sessionId, true);
    branchesKept = result.branches || [];
  }

  (dependencies.dispose ?? disposeRuntime)(sessionId, "session deleted");
  const sessionFile = binding?.sessionFile || manager?.getSessionFile?.();
  if (sessionFile) fs.rmSync(sessionFile, { force: true });
  removeSessionScratch(sessionId);
  await (dependencies.removeBackgroundJobs ?? removeBackgroundJobsForSession)(sessionId);
  clearSessionArtifactRequest(sessionId);
  deleteSessionBinding(sessionId);
  return { success: true, branchesKept: branchesKept.filter((branch): branch is string => !!branch) };
}

/** Persist model selection in Pi's session history, even before the next prompt. */
export async function setSessionModel(sessionId: string, modelId: unknown, getRuntime = getOrInitRuntime, thinkingLevel?: unknown) {
  if (typeof modelId !== "string" || !modelId.trim()) badRequest("modelId is required");
  if (thinkingLevel !== undefined && !["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(thinkingLevel as string)) badRequest("Invalid thinkingLevel");
  const runtime = await getRuntime(sessionId);
  return withSessionAdmission(runtime.session, async () => {
    const model = findAvailableModel(await runtime.session.modelRuntime.getAvailable(), modelId);
    if (!model) badRequest(`Unknown or unavailable model: ${modelId}`);
    if (!isSameModel(runtime.session.model, model)) await runtime.session.setModel(model);
    if (thinkingLevel !== undefined) runtime.session.setThinkingLevel(thinkingLevel);
    return { modelId: `${model.provider}/${model.id}`, thinkingLevel: runtime.session.thinkingLevel };
  });
}
