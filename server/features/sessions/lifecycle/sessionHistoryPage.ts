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

function fingerprint(messages: readonly HistoryMessage[], index: number): string {
  return createHash("sha256").update(JSON.stringify(messages.slice(0, index + 1))).digest("base64url");
}

function cursorAt(messages: readonly HistoryMessage[], index: number): string {
  return Buffer.from(JSON.stringify({ v: 1, index, key: fingerprint(messages, index) })).toString("base64url");
}

export function historyEndIndex(messages: readonly HistoryMessage[], before?: string): number {
  if (!before) return messages.length;
  try {
    if (before.length > 512) throw new Error("Invalid cursor");
    const cursor = JSON.parse(Buffer.from(before, "base64url").toString());
    if (cursor.v !== 1 || !Number.isInteger(cursor.index) || cursor.index <= 0 || cursor.index >= messages.length
      || messages[cursor.index]?.role !== "user" || cursor.key !== fingerprint(messages, cursor.index)) {
      throw new Error("History changed");
    }
    return cursor.index;
  } catch {
    conflict("Session history changed. Reopen the session to load older messages.");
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
  const end = historyEndIndex(messages, options.before);
  const starts = [0, ...messages.flatMap((message, index) => message.role === "user" && index > 0 && index < end ? [index] : [])];
  let start = end;
  let bytes = 0;
  let turns = 0;
  for (let position = starts.length - 1; position >= 0; position--) {
    const candidate = starts[position];
    if (candidate >= start) continue;
    const size = Buffer.byteLength(JSON.stringify(messages.slice(candidate, start)));
    if (turns && (turns >= (options.maxTurns ?? MAX_TURNS) || bytes + size > (options.targetBytes ?? TARGET_BYTES))) break;
    bytes += size;
    start = candidate;
    turns++;
  }
  return {
    messages: messages.slice(start, end).map((message, offset) => identifyHistoryMessage(message, start + offset, sessionId)),
    page: {
      hasMore: start > 0,
      beforeCursor: start > 0 ? cursorAt(messages, start) : undefined,
      startIndex: start,
      turnOffset: messages.slice(0, start).filter(message => message.role === "user").length,
    },
  };
}
