import type { SessionHistoryHandle } from "./sessionHistoryPort.ts";
import { SessionSummaryRepository, getSessionSummaryRepository } from "./sessionSummaryRepository.ts";
import { applySummaryEntry, applySummaryMessage, summaryFromHeader } from "./sessionSummaryProjection.ts";

/** Project an already-loaded manager once; never read/open a JSONL file here. */
export function indexLoadedSession(manager: SessionHistoryHandle, repository: SessionSummaryRepository = getSessionSummaryRepository()): void {
  const file = manager.getSessionFile?.();
  if (!file) return;
  const header = manager.getHeader?.();
  let summary = summaryFromHeader(header, file, new Date().toISOString()) ?? summaryFromHeader({
    type: "session", id: manager.getSessionId(), cwd: manager.getCwd?.() ?? "", timestamp: new Date().toISOString(),
  }, file, new Date().toISOString())!;
  for (const entry of manager.getEntries()) summary = applySummaryEntry(summary, entry);
  const name = manager.getSessionName?.();
  if (name !== undefined) summary.name = name.trim() || undefined;
  repository.update(summary.id, () => summary);
}

/** Event-driven metadata updates: O(1) in conversation length. */
export function recordSessionMessage(sessionId: string, message: any, repository: SessionSummaryRepository = getSessionSummaryRepository()): void {
  repository.update(sessionId, (summary) => summary ? applySummaryMessage(summary, message, new Date().toISOString()) : undefined);
}

export function recordSessionName(sessionId: string, name: unknown, repository: SessionSummaryRepository = getSessionSummaryRepository()): void {
  repository.update(sessionId, (summary) => summary ? { ...summary, name: typeof name === "string" ? name.trim() || undefined : undefined } : undefined);
}
