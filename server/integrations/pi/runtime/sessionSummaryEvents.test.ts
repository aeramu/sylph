import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionManager } from "../sessionSdk.ts";
import { addClient, removeClient } from "../../../platform/events/sseHub.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "sylph-summary-events-"));
vi.mock("../../../config.ts", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../config.ts")>(), SYLPH_DIR: root,
}));
const { subscribeRuntimeEvents } = await import("./runtimeEventAdapter.ts");
const { getSessionSummaryRepository } = await import("../../../features/sessions/lifecycle/sessionSummaryRepository.ts");
const { indexLoadedSession } = await import("../../../features/sessions/lifecycle/sessionSummaryService.ts");
afterEach(() => { fs.rmSync(path.join(root, "session-summaries.json"), { force: true }); vi.restoreAllMocks(); });

describe("event-driven session list metadata", () => {
  it("updates on messages and extension-driven renames without rereading entries or JSONL", async () => {
    const created = "2026-01-01T00:00:00.000Z";
    const history = path.join(root, "one.jsonl");
    fs.writeFileSync(history, "history is deliberately unreadable as JSON");
    const manager = {
      getSessionId: () => "one", getSessionFile: () => history, getCwd: () => root,
      getHeader: () => ({ type: "session", id: "one", cwd: root, timestamp: created }),
      getEntries: vi.fn(() => []), getBranch: () => [], appendCustomEntry: () => undefined, buildSessionContext: () => ({ messages: [] }),
    };
    indexLoadedSession(manager);
    manager.getEntries.mockClear();
    let listener!: (event: any) => void;
    const session = { subscribe: (callback: typeof listener) => { listener = callback; } };
    subscribeRuntimeEvents({ session }, manager, { nextSequence: () => 1 });
    listener({ type: "message_end", message: { role: "user", content: "First question", timestamp: Date.parse(created) + 1000 } });
    listener({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "partial" } });
    listener({ type: "message_end", message: { role: "assistant", content: "Answer", timestamp: Date.parse(created) + 2000 } });
    listener({ type: "session_info_changed", name: "Title set by extension" });
    listener({ type: "agent_end" });
    await vi.waitFor(() => expect(getSessionSummaryRepository().read().sources[history]?.sessionId).toBe("one"));
    expect(manager.getEntries).not.toHaveBeenCalled();
    expect(getSessionSummaryRepository().list()).toEqual([{
      id: "one", path: history, cwd: root, created, modified: "2026-01-01T00:00:02.000Z", firstMessage: "First question", name: "Title set by extension",
    }]);
    expect(fs.readFileSync(history, "utf8")).toBe("history is deliberately unreadable as JSON");
  });
});

it('broadcasts the persisted compaction marker only for successful compaction', () => {
  const manager = SessionManager.inMemory('/workspace');
  const first = manager.appendMessage({ role: 'user', content: 'Original', timestamp: 1 });
  const id = manager.appendCompaction('Saved summary', first, 100_000);
  let listener: (event: any) => void = () => {};
  subscribeRuntimeEvents({ sessionId: 's1', session: {
    subscribe: (callback: typeof listener) => { listener = callback; return () => {}; },
  } }, manager, { nextSequence: () => 1 });
  const payloads: any[] = [];
  const client = { write: (data: string) => { payloads.push(JSON.parse(data.slice(6))); return true; } };
  addClient(client as any);
  try {
    listener({ type: 'compaction_end', result: { summary: 'Saved summary' }, aborted: false });
    expect(payloads.at(-1)).toMatchObject({
      compactionMessage: { id, role: 'compactionSummary', summary: 'Saved summary' },
    });
    listener({ type: 'compaction_end', aborted: true });
    expect(payloads.at(-1)).not.toHaveProperty('compactionMessage');
  } finally {
    removeClient(client as any);
  }
});
