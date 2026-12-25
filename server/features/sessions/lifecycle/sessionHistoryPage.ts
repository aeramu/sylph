import { createHash } from "node:crypto";
import { conflict } from "../../../platform/http/errors.ts";

type HistoryMessage = Record<string, any>;
export interface HistoryPageOptions { before?: string; maxTurns?: number; targetBytes?: number }

export function sessionHistoryTitle(messages: readonly HistoryMessage[]): string | undefined {
  for (const message of messages) {
    if (message.role !== "user") continue;
    const content = message.displayText ?? message.content;
    const text = typeof content === "string" ? content : Array.isArray(content)
      ? content.filter((part: any) => part?.type === "text").map((part: any) => part.text ?? "").join("") : "";
    if (!text.trim()) continue;
    const line = text.trim().split("\n")[0];
    return line.length > 80 ? `${line.slice(0, 80)}…` : line;
  }
}

// A turn is indivisible: never separate an assistant's tool calls from results.
// Prefer a small payload over a fixed number of turns, but always include one.
const MAX_TURNS = 10;
const TARGET_BYTES = 256 * 1024;

// Entry IDs commit to their parent chain in Pi's immutable session tree.
// Keep the index private: neither IDs nor cached arrays go on the wire.
interface HistoryIndex { entries: readonly string[]; starts: number[]; sizes: Map<number, number> }
const indexes = new WeakMap<readonly HistoryMessage[], HistoryIndex>();
export function registerHistoryEntries(messages: readonly HistoryMessage[], entries: readonly string[]) {
  const starts = [0];
  for (let i = 1; i < messages.length; i++) if (messages[i].role === 'user') starts.push(i);
  indexes.set(messages, { entries, starts, sizes: new Map() });
}

function boundary(messages: readonly HistoryMessage[], index: number, sessionId: string) {
  const entries = indexes.get(messages)?.entries;
  const hash = createHash('sha256').update(sessionId).update(':');
  if (entries?.[index]) return hash.update(entries[index]).digest('base64url');
  // Legacy adapters lack entry IDs. Hash only their identity metadata, not
  // attachments or tool output. Anonymous messages have no other identity.
  for (let i = 0; i <= index; i++) {
    const m = messages[i];
    const id = entries?.[i] ?? m.clientMessageId ?? m.id ?? m.timestamp ?? m.toolCallId;
    hash.update(JSON.stringify(id == null ? m : [m.role, id]));
  }
  return hash.digest('base64url');
}

function cursorAt(messages: readonly HistoryMessage[], index: number, sessionId: string): string {
  return Buffer.from(JSON.stringify({ v: 2, index, key: boundary(messages, index, sessionId) })).toString('base64url');
}

function historyEndIndex(messages: readonly HistoryMessage[], sessionId: string, before?: string): number {
  if (!before) return messages.length;
  try {
    if (before.length > 512) throw new Error();
    const cursor = JSON.parse(Buffer.from(before, 'base64url').toString());
    if (cursor.v !== 2 || !Number.isInteger(cursor.index) || cursor.index <= 0 || cursor.index >= messages.length
      || messages[cursor.index]?.role !== 'user' || cursor.key !== boundary(messages, cursor.index, sessionId)) throw new Error();
    return cursor.index;
  } catch {
    conflict('Session history changed. Reopen the session to load older messages.');
  }
}

export function identifyHistoryMessage(message: HistoryMessage, index: number, sessionId: string): HistoryMessage {
  // Match live-event identity where available; give timestamp-less legacy entries
  // deterministic keys so prepending a page never remounts the existing rows.
  const id = message.clientMessageId || message.id || (typeof message.timestamp === "number"
    ? `${message.role}:${message.timestamp}`
    : `${sessionId}:history:${index}:${createHash("sha256").update(JSON.stringify(message)).digest("hex").slice(0, 16)}`);
  return { ...message, id, historyIndex: index };
}

export function paginateSessionHistory(messages: readonly HistoryMessage[], sessionId: string, options: HistoryPageOptions = {}) {
  const end = historyEndIndex(messages, sessionId, options.before);
  // Plain arrays in legacy adapters may be mutable; cache only registered projections.
  const index = indexes.get(messages);
  const starts = index?.starts ?? [0, ...messages.flatMap((m, i) => m.role === 'user' && i > 0 ? [i] : [])];
  let low = 0, high = starts.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (starts[mid] < end) low = mid + 1;
    else high = mid;
  }
  let position = low;
  let start = end, bytes = 0;
  while (position > 0 && low - position < Math.max(1, options.maxTurns ?? MAX_TURNS)) {
    const candidate = starts[position - 1];
    const size = index?.sizes.get(candidate) ?? Buffer.byteLength(JSON.stringify(messages.slice(candidate, start)));
    index?.sizes.set(candidate, size);
    if (position < low && bytes + size > (options.targetBytes ?? TARGET_BYTES)) break;
    bytes += size;
    start = candidate;
    position--;
    if (bytes >= (options.targetBytes ?? TARGET_BYTES)) break;
  }
  return {
    messages: messages.slice(start, end).map((message, offset) => identifyHistoryMessage(message, start + offset, sessionId)),
    page: {
      hasMore: start > 0,
      beforeCursor: start > 0 ? cursorAt(messages, start, sessionId) : undefined,
      startIndex: start,
      turnOffset: Math.max(0, position - Number(messages[0]?.role !== "user")),
    },
  };
}
