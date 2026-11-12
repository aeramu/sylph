import { sessionEntryToContextMessages, type SessionManager } from "../../../integrations/pi/sessionSdk.ts";

/**
 * The visible transcript is the selected branch, not the model's compacted
 * context. Keep original messages (including tool results and custom messages)
 * and expose each compaction where it happened, without applying context edits.
 * getEntries() would also include messages from abandoned branches.
 */
export function readSessionTranscript(
  manager: Pick<SessionManager, "getBranch">,
  liveMessages: readonly Record<string, any>[] = [],
): Record<string, any>[] {
  const transcript = manager.getBranch().flatMap((entry) => {
    const messages = sessionEntryToContextMessages(entry);
    return entry.type === "compaction"
      ? messages.filter((message) => message.role === "compactionSummary").map((message) => ({ ...message, id: entry.id }))
      : messages;
  });
  // Pi persists messages at message_end. Retain any in-flight tail in active
  // snapshots without replacing originals with context-edited model messages.
  const identity = (message: Record<string, any>) => JSON.stringify([
    message.role, message.timestamp, message.toolCallId, message.customType,
  ]);
  const persisted = new Set(transcript.map(identity));
  let tailStart = liveMessages.length;
  while (tailStart > 0 && !persisted.has(identity(liveMessages[tailStart - 1]))) tailStart--;
  return [...transcript, ...liveMessages.slice(tailStart).filter((message) =>
    message.role !== "compactionSummary" && message.role !== "branchSummary",
  )];
}

/** Same persisted marker for live events and subsequent history loads. */
export function latestCompactionMessage(manager: Pick<SessionManager, "getBranch">): Record<string, any> | undefined {
  const entry = manager.getBranch().findLast((entry) => entry.type === "compaction");
  if (!entry) return undefined;
  const message = sessionEntryToContextMessages(entry).find((message) => message.role === "compactionSummary");
  return message ? { ...message, id: entry.id } : undefined;
}
