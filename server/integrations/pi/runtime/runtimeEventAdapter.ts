import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { SessionHistoryHandle } from "../../../features/sessions/lifecycle/sessionHistoryPort.ts";
import { broadcast } from "../../../platform/events/sseHub.ts";
import { getContextInfo } from "./contextUsage.ts";
import { syncSessionModelMetadata } from "./modelMetadata.ts";
import { recordSessionMessage, recordSessionName } from "../../../features/sessions/lifecycle/sessionSummaryService.ts";
import { noteManagedSessionFile } from "../sessionSummaryIndex.ts";
import { consumePendingUserMessage } from "./pendingUserMessages.ts";
import { latestCompactionMessage } from "../../../features/sessions/lifecycle/sessionTranscript.ts";
import type { SessionRuntimeEvents } from "./sessionRuntimeTypes.ts";

const CONTEXT_EVENT_TYPES = new Set(["message_end", "agent_end", "compaction_end"]);

/** Keep cumulative partial messages out of token events; the delta is sufficient. */
export function projectRuntimeEvent(event: any, session: object): Record<string, unknown> {
  if (event.type === "message_start" && event.message?.role === "user") {
    const pending = consumePendingUserMessage(session);
    if (pending) {
      // Pi persists this same object after subscribers return, making the
      // client id, display text, and steering badge durable across reloads.
      if (pending.clientMessageId) event.message.clientMessageId = pending.clientMessageId;
      if (pending.displayText !== undefined) event.message.displayText = pending.displayText;
      if (pending.steered) event.message.steered = true;
      if (pending.files?.length) event.message.files = pending.files;
    }
  }

  if (event.type === "message_update") {
    const { partial: _partial, ...assistantMessageEvent } = event.assistantMessageEvent ?? {};
    return { type: event.type, assistantMessageEvent };
  }
  if (event.type === "agent_end") {
    const { messages: _messages, ...rest } = event;
    return rest;
  }
  return event;
}

export function subscribeRuntimeEvents(
  runtime: any,
  sessionManager: SessionHistoryHandle,
  events: SessionRuntimeEvents,
) {
  runtime.session.subscribe((event: AgentSessionEvent) => {
    const sessionId = sessionManager.getSessionId();
    // agent_end listeners run before Pi becomes idle. Do not await settlement
    // inside this listener: it would deadlock the run being settled.
    if ((event.type === "agent_end" || event.type === "compaction_end") && runtime.session.waitForIdle) {
      void runtime.session.waitForIdle().then(() => {
        if (syncSessionModelMetadata(runtime.session)) {
          broadcast({ type: "model_metadata_updated", sessionId, eventSeq: events.nextSequence(sessionId), context: getContextInfo(runtime.session) });
        }
      }).catch((error: unknown) => console.warn("[models] Session metadata sync failed:", error));
    }
    const projected = projectRuntimeEvent(event, runtime.session);
    if (event.type === "compaction_end" && event.result && !event.aborted) {
      projected.compactionMessage = latestCompactionMessage(sessionManager);
    }
    // Keep the list projection current using the event already in memory.
    // Never walk the conversation or reopen its JSONL file on live updates.
    try {
      if (event.type === "message_end" && (event.message.role === "user" || event.message.role === "assistant")) recordSessionMessage(sessionId, event.message);
      if (event.type === "session_info_changed") recordSessionName(sessionId, event.name);
      const file = sessionManager.getSessionFile?.();
      if (file && (event.type === "agent_end" || event.type === "compaction_end" || event.type === "session_info_changed")) {
        queueMicrotask(() => { void noteManagedSessionFile(sessionId, file).catch((error) => console.warn("[sessions] File stamp failed:", error)); });
      }
    } catch (error) { console.warn("[sessions] List metadata update failed:", error); }
    const payload: Record<string, unknown> = {
      sessionId,
      eventSeq: events.nextSequence(sessionId),
      ...projected,
    };
    if (CONTEXT_EVENT_TYPES.has(event.type)) {
      const context = getContextInfo(runtime.session);
      if (context) payload.context = context;
    }
    broadcast(payload);
  });
}
