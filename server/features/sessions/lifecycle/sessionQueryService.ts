import fs from "fs";
import path from "path";
import { getPendingUiRequests } from "../../interactions/uiRequestBroker.ts";
import { getActiveRuntime } from "../../../integrations/pi/runtime/runtimeManager.ts";
import { getProjects } from "../../projects/projectRepository.ts";
import { getRawManagedDirectories, getSessionDirectories, hasManagedWorktrees } from "../workspace/sessionWorkspace.ts";
import { getSessionBindings } from "../workspace/workspaceBindingRepository.ts";
import { notFound } from "../../../platform/http/errors.ts";
import { collectSessionSummaries } from "./sessionRepository.ts";

export interface SessionListQuery {
  projectId?: string;
  unprojected?: boolean;
}

export async function listSessions(query: SessionListQuery = {}): Promise<any[]> {
  const { projectId, unprojected = false } = query;
  // The HTTP path reads only Sylph's small metadata stores. Recovery and
  // external-file discovery run independently in the background.
  const allBindings = getSessionBindings();
  const projects = getProjects();
  const selectedProject = projectId ? projects.find((project) => project.id === projectId) : undefined;
  if (projectId && !selectedProject) notFound("Project not found");
  const bindingById = new Map(allBindings.filter((binding) => binding.projectId === projectId).map((binding) => [binding.sessionId, binding]));
  const allBindingById = new Map(allBindings.map((binding) => [binding.sessionId, binding]));
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const byId = collectSessionSummaries();

  return Array.from(byId.values())
    .filter((session) => projectId ? bindingById.has(session.id) : unprojected ? !allBindingById.get(session.id)?.projectId : true)
    .map((session) => {
      const binding = allBindingById.get(session.id);
      const status = getPendingUiRequests(session.id).length > 0
        ? "needsInput"
        : getActiveRuntime(session.id)?.session?.isStreaming ? "working" : undefined;
      const project = binding?.projectId ? projectsById.get(binding.projectId) : selectedProject;
      const sessionDirectories = binding?.directories ?? (binding && project ? getSessionDirectories(project, binding) : undefined);
      const directoryNames = sessionDirectories?.map((directory) => directory.name);
      const activeDirectory = sessionDirectories?.find((directory) => directory.directoryId === binding?.directoryId) ?? sessionDirectories?.[0];
      const configuredDirectory = project?.directories.find((directory) => directory.id === (activeDirectory?.directoryId ?? binding?.directoryId));
      const sourcePath = binding?.workspaceKind === "scratch" ? undefined : activeDirectory?.sourcePath ?? configuredDirectory?.path ?? binding?.cwd ?? session.cwd;
      // Keep the sidebar response limited to summary fields. Conversation
      // content/search text belongs in session detail, never in this list.
      return {
        id: session.id,
        ...(session.name ? { name: session.name } : {}),
        modified: session.modified,
        created: session.created,
        firstMessage: session.firstMessage,
        ...(status ? { status } : {}),
        projectId: binding?.projectId,
        projectName: project?.name,
        directoryName: binding?.workspaceKind === "scratch" ? "Temporary" : activeDirectory?.name || path.basename(binding?.cwd || session.cwd || "") || "Workspace",
        cwd: binding?.cwd || session.cwd,
        ...(sourcePath ? { sourcePath } : {}),
        ...(binding?.workspaceKind ? { workspaceKind: binding.workspaceKind } : {}),
        ...(binding?.directoryId ? { directoryId: binding.directoryId } : {}),
        ...(directoryNames?.length ? { directoryNames } : {}),
        ...(binding?.branch ? { branch: binding.branch } : {}),
        ...(binding && hasManagedWorktrees(binding) ? {
          worktree: true,
          worktreeMissing: getRawManagedDirectories(binding).some((directory) => !fs.existsSync(directory.path)),
        } : {}),
      };
    })
    .sort((a, b) => new Date(b.modified).getTime() - new Date(a.modified).getTime());
}
