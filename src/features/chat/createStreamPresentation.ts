import type { SessionScopedEvent } from './createSessionStream';

// Throttle presentation, not transport: only adjacent text/reasoning deltas
// may merge. Everything else is an ordering barrier and is delivered at once.
// In particular, message_end/agent_end always flush the final text first.
export const STREAM_PRESENTATION_INTERVAL_MS = 75;

type DeltaEvent = SessionScopedEvent & {
  message?: { id?: string; responseId?: string; role?: string; toolCallId?: string };
  assistantMessageEvent: { type: 'text_delta' | 'thinking_delta'; delta: string; contentIndex?: number; index?: number };
};

function isDelta(event: SessionScopedEvent): event is DeltaEvent {
  const update = event.assistantMessageEvent as DeltaEvent['assistantMessageEvent'] | undefined;
  return event.type === 'message_update'
    && (update?.type === 'text_delta' || update?.type === 'thinking_delta')
    && typeof update.delta === 'string';
}

function sameStream(a: DeltaEvent, b: DeltaEvent): boolean {
  return a.sessionId === b.sessionId
    && a.message?.id === b.message?.id
    && a.message?.responseId === b.message?.responseId
    && a.message?.role === b.message?.role
    && a.message?.toolCallId === b.message?.toolCallId
    && a.assistantMessageEvent.type === b.assistantMessageEvent.type
    && a.assistantMessageEvent.contentIndex === b.assistantMessageEvent.contentIndex
    && a.assistantMessageEvent.index === b.assistantMessageEvent.index;
}

export function createStreamPresentation(deliver: (event: SessionScopedEvent) => void) {
  let pending: DeltaEvent | undefined;
  let chunks: string[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
    pending = undefined;
    chunks = [];
  };
  const flush = () => {
    const event = pending;
    const delta = chunks.join('');
    cancel();
    if (event) deliver({ ...event, assistantMessageEvent: { ...event.assistantMessageEvent, delta } });
  };
  const push = (event: SessionScopedEvent) => {
    if (!isDelta(event)) {
      flush();
      deliver(event);
      return;
    }
    if (pending && !sameStream(pending, event)) flush();
    pending = event; // Retain the latest metadata/sequence, without mutating SSE events.
    chunks.push(event.assistantMessageEvent.delta);
    // Do not reset on each delta: a continuous stream must not starve the UI.
    timer ??= setTimeout(flush, STREAM_PRESENTATION_INTERVAL_MS);
  };
  return { push, flush, cancel };
}
