import { sessionEntryToContextMessages, type SessionManager } from "../../../integrations/pi/sessionSdk.ts";

import { registerHistoryEntries } from './sessionHistoryPage.ts';

type Manager = Pick<SessionManager, 'getBranch'> & Partial<Pick<SessionManager, 'getLeafEntry'>>;
type Message = Record<string, any>;
const identity = (message: Message) => JSON.stringify([
  message.role, message.timestamp, message.toolCallId, message.customType,
]);

// Pi entries are append-only. A different leaf (including a branch switch)
// invalidates the projection. Evict the projection with the runtime manager.
const projections = new WeakMap<Manager, ReturnType<typeof project>>();
function project(manager: Manager) {
  const messages: Message[] = [];
  const entries: string[] = [];
  for (const entry of manager.getBranch()) {
    for (const message of sessionEntryToContextMessages(entry)) {
      if (entry.type === 'compaction' && message.role !== 'compactionSummary') continue;
      messages.push(entry.type === 'compaction' ? { ...message, id: entry.id } : message);
      entries.push(entry.id);
    }
  }
  registerHistoryEntries(messages, entries);
  return { leaf: manager.getLeafEntry?.(), messages, entries, persisted: new Set(messages.map(identity)) };
}

/** Selected branch, including original pre-compaction messages. Treat as immutable. */
export function readSessionTranscript(manager: Manager, liveMessages: readonly Message[] = []): readonly Message[] {
  const leaf = manager.getLeafEntry?.();
  let state = projections.get(manager);
  if (!leaf || !state || state.leaf !== leaf) {
    state = project(manager);
    if (leaf) projections.set(manager, state);
  }
  // Only the not-yet-persisted tail can come from model context.
  let start = liveMessages.length;
  while (start > 0 && !state.persisted.has(identity(liveMessages[start - 1]))) start--;
  if (start === liveMessages.length) return state.messages;
  const tail = liveMessages.slice(start).filter(message =>
    message.role !== 'compactionSummary' && message.role !== 'branchSummary');
  if (!tail.length) return state.messages;
  const messages = [...state.messages, ...tail];
  registerHistoryEntries(messages, state.entries);
  return messages;
}

/** Same persisted marker for live events and subsequent history loads. */
export function latestCompactionMessage(manager: Pick<SessionManager, "getBranch">): Record<string, any> | undefined {
  const entry = manager.getBranch().findLast((entry) => entry.type === "compaction");
  if (!entry) return undefined;
  const message = sessionEntryToContextMessages(entry).find((message) => message.role === "compactionSummary");
  return message ? { ...message, id: entry.id } : undefined;
}
