import { createSignal, onCleanup } from 'solid-js';
import { reconcile, unwrap, type SetStoreFunction } from 'solid-js/store';
import type { ChatMessage } from '../../types';
import { mapSessionSnapshotMessages } from '../../lib/messages';
import { getOlderHistory, type HistoryPage, type SessionSnapshot } from './api';
import { ChatHistoryController } from './createChatHistory';
import { createChatScroll } from './createChatScroll';
import { createHistoryJobs } from './historyJobs';
import type { SessionScopedEvent } from './createSessionStream';

export function createConversationHistory(options: {
  sessionId: () => string | undefined;
  messages: ChatMessage[];
  setMessages: SetStoreFunction<ChatMessage[]>;
  restore: (id: string, data: SessionSnapshot) => void;
  sendError: (id: string) => ChatMessage | undefined;
  flush: () => void;
  dispatch: (event: SessionScopedEvent) => void;
}) {
  const { messages, setMessages } = options;
  const jobs = createHistoryJobs();
  const chatHistory = new ChatHistoryController<SessionScopedEvent>();
  const [historyLoading, setHistoryLoading] = createSignal(false);
  const [historyError, setHistoryError] = createSignal('');
  const [historyPage, setHistoryPage] = createSignal<HistoryPage>();
  const [olderHistoryLoading, setOlderHistoryLoading] = createSignal(false);
  const [olderHistoryError, setOlderHistoryError] = createSignal('');
  let olderHistoryRequest = 0;
  let historyRequest = 0;
  let lastTimelineScrollTop = 0;
  const chatScroll = createChatScroll({
    onGeometryChange: area => {
      lastTimelineScrollTop = area.scrollTop;
      // A short first page cannot emit an upward scroll event. Keep loading
      // complete older turns until the viewport is scrollable or history ends.
      if (area.clientHeight > 0 && area.scrollHeight <= area.clientHeight + 1
        && historyPage()?.hasMore && !historyError() && !olderHistoryError()) void loadOlderHistory();
    },
  });

  const loadOlderHistory = async () => {
    const id = options.sessionId();
    const cursor = historyPage()?.beforeCursor;
    if (!id || !cursor || historyLoading() || olderHistoryLoading()) return;
    const request = ++olderHistoryRequest;
    chatScroll.beforePrepend();
    setOlderHistoryLoading(true);
    setOlderHistoryError('');
    try {
      const data = await getOlderHistory(id, cursor);
      if (request !== olderHistoryRequest) return;
      await chatScroll.waitForSwipe();
      if (request !== olderHistoryRequest || id !== options.sessionId()) return;
      const existing = new Set(messages.map(message => message.id));
      const older = jobs.prepend(data.messages).filter(message => !existing.has(message.id));
      chatScroll.commitPrepend(() => {
        setMessages(reconcile([...older, ...unwrap(messages)], { key: 'id' }));
        setHistoryPage(data.page);
      });
    } catch (error) {
      if (request === olderHistoryRequest && id === options.sessionId()) {
        setOlderHistoryError(error instanceof Error ? error.message : 'Could not load older messages.');
      }
    } finally {
      if (request === olderHistoryRequest) {
        setOlderHistoryLoading(false);
        chatScroll.afterPrepend();
      }
    }
  };

  const onTimelineScroll = (event: Event) => {
    chatScroll.onScroll();
    const area = event.currentTarget as HTMLDivElement;
    const movedUp = area.scrollTop < lastTimelineScrollTop;
    lastTimelineScrollTop = area.scrollTop;
    if (movedUp && area.scrollTop < 100 && !chatScroll.pinnedToBottom() && !olderHistoryError()) void loadOlderHistory();
  };

  const fetchHistory = async () => {
    // Preserve received text even if recovery fails. New events are captured
    // by chatHistory until the authoritative snapshot has been applied.
    options.flush();
    const sessionId = options.sessionId();
    if (!sessionId) {
      chatHistory.cancel();
      setMessages([]);
      setHistoryLoading(false);
      chatScroll.historyReady();
      return;
    }
    if (historyPage()) chatScroll.beginRecovery();
    const request = ++historyRequest;
    setHistoryLoading(true);
    olderHistoryRequest++;
    setOlderHistoryLoading(false);
    setOlderHistoryError('');
    setHistoryError('');
    try {
      const loaded = await chatHistory.load(sessionId, historyPage()?.startIndex);
      if (!loaded) return;
      const { snapshot: data, events } = loaded;
      const recovering = !!historyPage();
      setHistoryPage(data.page);
      jobs.reset(data);
      const mapped = mapSessionSnapshotMessages(data);
      const sendError = options.sendError(sessionId);
      const next = sendError ? [...mapped, sendError] : mapped;
      setMessages(recovering ? reconcile(next, { key: 'id' }) : next);
      options.restore(sessionId, data);
      for (const event of events) options.dispatch(event);
    } catch (err) {
      if (request !== historyRequest || options.sessionId() !== sessionId) return;
      console.error('Failed to load history:', err);
      setHistoryError('Could not load this conversation.');
    } finally {
      if (request === historyRequest && options.sessionId() === sessionId) {
        setHistoryLoading(false);
        if (!historyError() || historyPage()) chatScroll.historyReady();
      }
    }
  };

  const cancel = () => {
    historyRequest++;
    olderHistoryRequest++;
    chatHistory.cancel();
  };
  onCleanup(cancel);
  const reset = (key: string) => {
    cancel();
    jobs.reset({});
    setHistoryPage(undefined);
    setOlderHistoryLoading(false);
    setOlderHistoryError('');
    chatScroll.switchSession(key);
    setHistoryLoading(!!options.sessionId());
    setHistoryError('');
  };
  return { historyLoading, historyError, historyPage, olderHistoryLoading, olderHistoryError,
    fetchHistory, chatScroll, onTimelineScroll, loadOlderHistory, reset,
    ready: () => { setHistoryLoading(false); chatScroll.historyReady(); },
    capture: (event: SessionScopedEvent) => chatHistory.capture(event), observe: jobs.observe };
}
