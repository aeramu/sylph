import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionSummaryRepository } from "./sessionSummaryRepository.ts";
import { indexLoadedSession, recordSessionMessage, recordSessionName } from "./sessionSummaryService.ts";
import type { SessionSummary } from "./sessionSummaryTypes.ts";

let root: string;
let file: string;
let repository: SessionSummaryRepository;
const created = "2026-01-01T00:00:00.000Z";
const summary: SessionSummary = { id: "one", path: "/history/one.jsonl", cwd: "/workspace", created, modified: created, firstMessage: "Hello" };
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sylph-summary-repository-"));
  file = path.join(root, "summaries.json");
  repository = new SessionSummaryRepository(file);
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); vi.restoreAllMocks(); });

describe("owned session list metadata", () => {
  it("lists immediately with an absent/corrupt index, without importing history", () => {
    expect(repository.list()).toEqual([]);
    expect(repository.read().initialized).toBe(false);
    fs.writeFileSync(file, "invalid JSON");
    expect(repository.list()).toEqual([]);
  });

  it("upgrades the previous cache using metadata only and drops unused message counts", () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, files: { [summary.path]: { signature: "sig", summary: { ...summary, messageCount: 100, allMessagesText: "unused" } } } }));
    expect(repository.list()).toEqual([summary]);
    repository.finishImport();
    expect(JSON.parse(fs.readFileSync(file, "utf8")).version).toBe(2);
    expect(fs.readFileSync(file, "utf8")).not.toContain("allMessagesText");
    expect(fs.readFileSync(file, "utf8")).not.toContain("messageCount");
  });

  it("persists updates across restarts and removes deleted sessions", () => {
    repository.update(summary.id, () => summary);
    expect(new SessionSummaryRepository(file).list()).toEqual([summary]);
    recordSessionName(summary.id, " Renamed ", repository);
    expect(repository.list()[0].name).toBe("Renamed");
    repository.remove(summary.id);
    expect(new SessionSummaryRepository(file).list()).toEqual([]);
  });

  it("does not let slow imports overwrite live edits or resurrect deleted chats", () => {
    repository.update(summary.id, () => summary);
    repository.update("two", () => ({ ...summary, id: "two", path: "/history/two.jsonl" }));
    const baseline = repository.read().revision;
    recordSessionName(summary.id, "Live edit", repository);
    repository.remove("two");
    expect(repository.importBatch([
      { file: summary.path, signature: "old", summary: { ...summary, name: "Stale" } },
      { file: "/history/two.jsonl", signature: "old", summary: { ...summary, id: "two" } },
    ], baseline)).toEqual([]);
    expect(repository.list()).toEqual([{ ...summary, name: "Live edit" }]);
  });

  it("also protects live workspace/project changes from stale imports", () => {
    repository.update(summary.id, () => summary);
    const baseline = repository.read().revision;
    repository.touch(summary.id);
    expect(repository.importBatch([{ file: summary.path, signature: "stale", summary }], baseline)).toEqual([]);
    expect(repository.list()).toEqual([summary]);
  });

  it("accepts source stamps only for the exact live revision", () => {
    repository.update(summary.id, () => summary);
    const revision = repository.read().sessions.one.revision;
    recordSessionName(summary.id, "New", repository);
    repository.noteSource(summary.path, { signature: "stale", sessionId: summary.id }, revision);
    expect(repository.read().sources).toEqual({});
    repository.noteSource(summary.path, { signature: "current", sessionId: summary.id }, repository.read().sessions.one.revision);
    expect(repository.read().sources[summary.path].signature).toBe("current");
  });

  it("seeds from an already-loaded manager and updates messages without walking history again", () => {
    const entries = vi.fn(() => [
      { type: "message", message: { role: "user", content: "First question", timestamp: Date.parse(created) + 1000 } },
      { type: "session_info", name: "Original title" },
    ]);
    const manager = {
      getSessionId: () => "one", getSessionFile: () => summary.path, getCwd: () => summary.cwd,
      getHeader: () => ({ type: "session", id: "one", cwd: summary.cwd, timestamp: created }),
      getEntries: entries, getBranch: entries, appendCustomEntry: () => undefined, buildSessionContext: () => ({ messages: [] }),
    };
    indexLoadedSession(manager, repository);
    entries.mockClear();
    recordSessionMessage("one", { role: "assistant", content: "Do not retain this answer", timestamp: Date.parse(created) + 2000 }, repository);
    recordSessionMessage("one", { role: "toolResult", content: "large tool output", timestamp: Date.now() }, repository);
    recordSessionName("one", "New title", repository);
    expect(entries).not.toHaveBeenCalled();
    expect(repository.list()).toEqual([{ ...summary, firstMessage: "First question", name: "New title", modified: "2026-01-01T00:00:02.000Z" }]);
    expect(fs.readFileSync(file, "utf8")).not.toMatch(/Do not retain|large tool output/);
  });

  it("records the first displayed user text once, bounded and without images", () => {
    repository.update(summary.id, () => ({ ...summary, firstMessage: "" }));
    recordSessionMessage("one", { role: "user", displayText: "x".repeat(600), content: [{ type: "image", data: "private image" }], timestamp: Date.parse(created) + 1000 }, repository);
    recordSessionMessage("one", { role: "user", content: "Second question", timestamp: Date.parse(created) + 2000 }, repository);
    expect(repository.list()[0].firstMessage).toBe("x".repeat(500));
    expect(fs.readFileSync(file, "utf8")).not.toContain("private image");
  });
});
