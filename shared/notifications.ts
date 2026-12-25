export interface SylphNotification {
  title: string;
  body: string;
  tag: string;
  sessionId?: string;
}

const INPUT_METHODS = new Set(['select', 'confirm', 'input', 'editor', 'questions']);

/** Convert a live agent event into the small set of events worth interrupting the user for. */
export function notificationForSessionEvent(
  event: { type?: string; method?: string; sessionId?: string },
  sessionTitle?: string,
  failed = false,
): SylphNotification | null {
  const label = sessionTitle?.trim() || 'Your task';
  if (event.type === 'extension_ui_request' && event.method && INPUT_METHODS.has(event.method)) {
    return {
      title: 'Sylph needs your input',
      body: `${label} is waiting for you.`,
      tag: `sylph-input-${event.sessionId || 'session'}`,
      sessionId: event.sessionId,
    };
  }
  if (event.type === 'agent_end') {
    return {
      title: failed ? 'Sylph hit a problem' : 'Sylph finished',
      body: failed ? `${label} ended with an error.` : `${label} is ready.`,
      tag: `sylph-complete-${event.sessionId || 'session'}`,
      sessionId: event.sessionId,
    };
  }
  return null;
}

