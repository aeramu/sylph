import fs from "node:fs";
import { SessionManager } from "../../../integrations/pi/sessionSdk.ts";
import { getSessionSummaryRepository } from "./sessionSummaryRepository.ts";
import type { SessionBinding } from "../workspace/workspaceTypes.ts";

export function openStoredSession(sessionId: string, binding?: SessionBinding): SessionManager | undefined {
  if (binding?.sessionFile && fs.existsSync(binding.sessionFile)) {
    const manager = SessionManager.open(binding.sessionFile);
    if (manager.getSessionId() === sessionId) return manager;
  }
  return undefined;
}

export async function findStoredSession(sessionId: string, binding?: SessionBinding): Promise<SessionManager | undefined> {
  const bound = openStoredSession(sessionId, binding);
  if (bound) return bound;
  try {
    const session = (await SessionManager.listAll()).find((entry) => entry.id === sessionId);
    if (session?.path && fs.existsSync(session.path)) return SessionManager.open(session.path);
  } catch { /* unavailable global session index */ }
  return undefined;
}

export function collectSessionSummaries() {
  return new Map(getSessionSummaryRepository().list().map((session) => [session.id, session]));
}
