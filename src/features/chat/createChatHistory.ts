import { SessionEventBuffer } from '../../lib/sessionEventBuffer';
import { getOlderHistory, getSession, type SessionSnapshot } from './api';

export class ChatHistoryController<T extends { type: string; sessionId?: string; eventSeq?: number }> {
  private requestSequence = 0;
  readonly eventBuffer = new SessionEventBuffer<T>();

  async load(sessionId: string, restoreStart?: number): Promise<{ snapshot: SessionSnapshot; events: T[] } | undefined> {
    const sequence = ++this.requestSequence;
    this.eventBuffer.begin(sessionId);
    try {
      let snapshot = await getSession(sessionId);
      if (sequence !== this.requestSequence) return undefined;
      // Replay the previously visible range from the authoritative branch.
      // Keep live events buffered until every missing page is accounted for.
      const pages = [snapshot.messages ?? []];
      let page = snapshot.page;
      while (restoreStart !== undefined && page?.beforeCursor && page.startIndex > restoreStart) {
        const older = await getOlderHistory(sessionId, page.beforeCursor);
        if (sequence !== this.requestSequence) return undefined;
        if (older.page.startIndex >= page.startIndex) throw new Error('History cursor did not advance');
        pages.push(older.messages);
        page = older.page;
      }
      if (pages.length > 1) snapshot = { ...snapshot, page, messages: pages.reverse().flat() };
      return { snapshot, events: this.eventBuffer.finish(sessionId, snapshot.eventSeq) };
    } catch (error) {
      if (sequence !== this.requestSequence) return undefined;
      this.eventBuffer.cancel();
      throw error;
    }
  }

  cancel(): void {
    this.requestSequence++;
    this.eventBuffer.cancel();
  }

  capture(event: T): boolean {
    return this.eventBuffer.capture(event);
  }
}
