import type { SessionSummary } from "./sessionSummaryTypes.ts";

export const EMPTY_SESSION_PREVIEW = "";
const PREVIEW_LENGTH = 500;

function previewText(message: any): string {
  if (typeof message.displayText === "string") return message.displayText.slice(0, PREVIEW_LENGTH);
  if (typeof message.content === "string") return message.content.slice(0, PREVIEW_LENGTH);
  if (!Array.isArray(message.content)) return "";
  let preview = "";
  for (const block of message.content) {
    if (block?.type !== "text" || typeof block.text !== "string") continue;
    preview = (preview ? `${preview} ` : "") + block.text.slice(0, PREVIEW_LENGTH - preview.length);
    if (preview.length >= PREVIEW_LENGTH) break;
  }
  return preview.slice(0, PREVIEW_LENGTH);
}

export function applySummaryMessage(summary: SessionSummary, message: any, fallbackTimestamp?: string): SessionSummary {
  if (!message || (message.role !== "user" && message.role !== "assistant")) return summary;
  const timestamp = typeof message.timestamp === "number" ? message.timestamp : Date.parse(fallbackTimestamp ?? "");
  const modified = Number.isFinite(timestamp) && timestamp > Date.parse(summary.modified)
    ? new Date(timestamp).toISOString() : summary.modified;
  const preview = message.role === "user" && summary.firstMessage === EMPTY_SESSION_PREVIEW ? previewText(message) : "";
  return { ...summary, modified, ...(preview ? { firstMessage: preview } : {}) };
}

export function applySummaryEntry(summary: SessionSummary, entry: any): SessionSummary {
  if (entry?.type === "session_info") return { ...summary, name: typeof entry.name === "string" ? entry.name.trim() || undefined : undefined };
  if (entry?.type === "message") return applySummaryMessage(summary, entry.message, entry.timestamp);
  return summary;
}

export function summaryFromHeader(header: any, file: string, fallbackTimestamp: string): SessionSummary | undefined {
  if (header?.type !== "session" || typeof header.id !== "string") return undefined;
  const timestamp = Date.parse(header.timestamp);
  const created = Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : fallbackTimestamp;
  return { id: header.id, path: file, cwd: typeof header.cwd === "string" ? header.cwd : "", created, modified: created, firstMessage: EMPTY_SESSION_PREVIEW };
}
