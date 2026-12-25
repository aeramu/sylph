import { createSignal, onCleanup, onMount } from 'solid-js';
import { notificationForSessionEvent, showBrowserNotification } from '../../lib/browserNotifications';
import { trackSessionEvent, sessionStatuses } from '../../lib/sessionStatus';
import { connectSessionStream, PendingSessionEvents, type SessionScopedEvent } from './createSessionStream';
import { createStreamPresentation } from './createStreamPresentation';

export function createConversationStream(options: {
  sessionId: () => string | undefined;
  title: () => string;
  reconnect: () => void;
  capture: (event: SessionScopedEvent) => boolean;
  deliver: (event: SessionScopedEvent) => void;
}) {
  const [isConnected, setIsConnected] = createSignal(false);
  const pendingSessionEvents = new PendingSessionEvents<SessionScopedEvent>();
  const presentation = createStreamPresentation(options.deliver);
  onMount(() => {
    const disconnect = connectSessionStream({
      onConnectionChange: (connected) => {
        setIsConnected(connected);
        if (connected) window.dispatchEvent(new Event('sylph:session-list-updated'));
      },
      onReconnect: options.reconnect,
      onEvent: (event) => {
        if (event.type === 'session_list_updated') {
          window.dispatchEvent(new Event('sylph:session-list-updated'));
          return;
        }
        const previousStatus = event.sessionId ? sessionStatuses[event.sessionId] : undefined;
        trackSessionEvent(event);
        if (!event.sessionId || (event.sessionId === options.sessionId() && !options.capture(event))) {
          presentation.push(event);
        } else if (!options.sessionId()) pendingSessionEvents.capture(event);
        const notification = notificationForSessionEvent(
          event,
          event.sessionId === options.sessionId() ? options.title() : undefined,
          previousStatus === 'error',
        );
        if (notification) void showBrowserNotification(notification).catch((error) => {
          console.warn('Failed to show browser notification:', error);
        });
      },
    });
    onCleanup(disconnect);
  });
  onCleanup(presentation.cancel);
  return { isConnected, pendingSessionEvents, ...presentation };
}
