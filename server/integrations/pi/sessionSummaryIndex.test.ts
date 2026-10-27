import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionManager } from "./sessionSdk.ts";
import { SessionSummaryIndex, readSessionForImport, noteManagedSessionFile } from "./sessionSummaryIndex.ts";
import { SessionSummaryRepository } from "../../features/sessions/lifecycle/sessionSummaryRepository.ts";
import { recordSessionName } from "../../features/sessions/lifecycle/sessionSummaryService.ts";

let root: string;
let sessionsRoot: string;
let file: string;
let repository: SessionSummaryRepository;
const created = "2026-01-01T00:00:00.000Z";
function sessionFile(id: string, extra: unknown[] = [], directory = "--workspace--") {
  const file = path.join(sessionsRoot, directory, `${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [
    { type: "session", version: 3, id, cwd: "/workspace", timestamp: created },
    { type: "message", message: { role: "user", content: "Hello", timestamp: Date.parse(created) + 1000 } },
    ...extra,
  ].map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  return file;
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sylph-summary-import-"));
  sessionsRoot = path.join(root, "sessions");
  file = path.join(root, "summaries.json");
  repository = new SessionSummaryRepository(file);
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); vi.restoreAllMocks(); });

describe("background session import", () => {
  it("does not run because metadata was listed, even with no index or changed histories", async () => {
    const history = sessionFile("one");
    const readSession = vi.fn(readSessionForImport);
    const importer = new SessionSummaryIndex(sessionsRoot, repository, { readSession });
    expect(repository.list()).toEqual([]);
    expect(readSession).not.toHaveBeenCalled();
    await importer.reconcile();
    fs.appendFileSync(history, JSON.stringify({ type: "session_info", name: "External title" }) + "\n");
    readSession.mockClear();
    expect(repository.list()[0].name).toBeUndefined();
    expect(new SessionSummaryRepository(file).list()).toHaveLength(1);
    expect(readSession).not.toHaveBeenCalled();
    await importer.reconcile();
    expect(repository.list()[0].name).toBe("External title");
  });

  it("serves list metadata while a cold background import is blocked", async () => {
    const history = sessionFile("one");
    let release!: (value: Awaited<ReturnType<typeof readSessionForImport>>) => void;
    const readSession = vi.fn(() => new Promise<Awaited<ReturnType<typeof readSessionForImport>>>((resolve) => { release = resolve; }));
    const pending = new SessionSummaryIndex(sessionsRoot, repository, { readSession }).reconcile();
    await vi.waitFor(() => expect(readSession).toHaveBeenCalledOnce());
    expect(repository.list()).toEqual([]);
    release(await readSessionForImport(history, created));
    await pending;
    expect(repository.list()).toHaveLength(1);
  });

  it("can rebuild lost workspace bindings from unchanged indexed files once at startup", async () => {
    sessionFile("one", [{ type: "custom", customType: "sylph.workspace", data: { version: 1, cwd: "/workspace", projectId: "project-1" } }]);
    await new SessionSummaryIndex(sessionsRoot, repository).reconcile();
    const onWorkspace = vi.fn();
    const readSession = vi.fn(readSessionForImport);
    const importer = new SessionSummaryIndex(sessionsRoot, repository, { recoverWorkspace: true, onWorkspace, readSession });
    await importer.reconcile();
    await importer.reconcile();
    expect(readSession).toHaveBeenCalledOnce();
    expect(onWorkspace).toHaveBeenCalledWith(expect.objectContaining({ id: "one" }), expect.objectContaining({ projectId: "project-1" }));
  });

  it("imports Pi's list fields without retaining full text or unused message counts", async () => {
    const history = sessionFile("one", [
      { type: "message", timestamp: "2026-01-01T00:00:02Z", message: { role: "assistant", content: [{ type: "text", text: "Answer" }] } },
      { type: "message", message: { role: "toolResult", content: "secret tool output", timestamp: Date.now() } },
      { type: "session_info", name: " Latest name " },
    ]);
    await new SessionSummaryIndex(sessionsRoot, repository).reconcile();
    const [expected] = await SessionManager.list("/workspace", path.dirname(history));
    expect(repository.list()).toEqual([{ id: expected.id, path: history, cwd: expected.cwd, name: expected.name, created: expected.created.toISOString(), modified: expected.modified.toISOString(), firstMessage: expected.firstMessage }]);
    expect(repository.read().initialized).toBe(true);
    expect(fs.readFileSync(file, "utf8")).not.toMatch(/secret tool output|allMessagesText|messageCount/);
  });

  it("imports only changed files and reuses persisted source stamps after a restart", async () => {
    const history = sessionFile("one");
    const deleted = sessionFile("two");
    const readSession = vi.fn(readSessionForImport);
    const importer = new SessionSummaryIndex(sessionsRoot, repository, { readSession });
    await importer.reconcile();
    readSession.mockClear();
    await new SessionSummaryIndex(sessionsRoot, new SessionSummaryRepository(file), { readSession }).reconcile();
    expect(readSession).not.toHaveBeenCalled();
    fs.appendFileSync(history, JSON.stringify({ type: "session_info", name: "New" }) + "\n");
    fs.rmSync(deleted);
    await importer.reconcile();
    expect(readSession).toHaveBeenCalledTimes(1);
    expect(repository.list().map((session) => session.id)).toEqual(["one"]);
  });

  it("never reimports an active managed chat and stamps our own writes without parsing", async () => {
    const history = sessionFile("one");
    const readSession = vi.fn(readSessionForImport);
    const importer = new SessionSummaryIndex(sessionsRoot, repository, { readSession });
    await importer.reconcile();
    fs.appendFileSync(history, JSON.stringify({ type: "session_info", name: "Live title" }) + "\n");
    recordSessionName("one", "Live title", repository);
    readSession.mockClear();
    await new SessionSummaryIndex(sessionsRoot, repository, { readSession, isActive: () => true }).reconcile();
    expect(readSession).not.toHaveBeenCalled();
    await noteManagedSessionFile("one", history, repository);
    await importer.reconcile();
    expect(readSession).not.toHaveBeenCalled();
    expect(repository.list()[0].name).toBe("Live title");
  });

  it("coalesces concurrent background reconciliations", async () => {
    sessionFile("one");
    const readSession = vi.fn(readSessionForImport);
    const importer = new SessionSummaryIndex(sessionsRoot, repository, { readSession });
    await Promise.all([importer.reconcile(), importer.reconcile(), importer.reconcile()]);
    expect(readSession).toHaveBeenCalledTimes(1);
  });

  it("includes bound custom stores and recovers portable workspace metadata", async () => {
    const custom = path.join(root, "custom.jsonl");
    fs.writeFileSync(custom, [
      { type: "session", id: "custom", timestamp: created, cwd: "/custom" },
      { type: "custom", customType: "sylph.workspace", data: { version: 1, cwd: "/custom", projectId: "project-1" } },
    ].map((entry) => JSON.stringify(entry)).join("\n"));
    const onWorkspace = vi.fn();
    await new SessionSummaryIndex(sessionsRoot, repository, { sessionFiles: () => [custom], onWorkspace }).reconcile();
    expect(repository.list()[0].id).toBe("custom");
    expect(onWorkspace).toHaveBeenCalledWith(expect.objectContaining({ id: "custom" }), expect.objectContaining({ projectId: "project-1" }));
  });

  it("does not publish history that changed during its import", async () => {
    const history = sessionFile("one");
    const readSession = vi.fn(async (...args: Parameters<typeof readSessionForImport>) => {
      const result = await readSessionForImport(...args);
      fs.appendFileSync(history, "\n");
      return result;
    });
    await new SessionSummaryIndex(sessionsRoot, repository, { readSession }).reconcile();
    expect(repository.list()).toEqual([]);
    expect(repository.read().sources).toEqual({});
  });

  it("does not overwrite a rename or deletion that happened during an import", async () => {
    const history = sessionFile("one");
    await new SessionSummaryIndex(sessionsRoot, repository).reconcile();
    fs.appendFileSync(history, "\n");
    const readSession = vi.fn(async (...args: Parameters<typeof readSessionForImport>) => {
      const result = await readSessionForImport(...args);
      recordSessionName("one", "Live rename", repository);
      return result;
    });
    await new SessionSummaryIndex(sessionsRoot, repository, { readSession }).reconcile();
    expect(repository.list()[0].name).toBe("Live rename");
    const deleteWhileReading = async (...args: Parameters<typeof readSessionForImport>) => {
      const result = await readSessionForImport(...args);
      repository.remove("one");
      return result;
    };
    await new SessionSummaryIndex(sessionsRoot, repository, { readSession: deleteWhileReading }).reconcile();
    expect(repository.list()).toEqual([]);
  });

  it("bounds previews, honors title clears and leaves history byte-for-byte unchanged", async () => {
    const history = sessionFile("one");
    fs.writeFileSync(history, [
      { type: "session", id: "one", timestamp: created },
      { type: "message", message: { role: "user", content: [{ type: "image", data: "private image" }, { type: "text", text: "x".repeat(1000) }] } },
      { type: "session_info", name: "Old" }, { type: "session_info", name: "" },
    ].map((entry) => JSON.stringify(entry)).join("\n"));
    const before = fs.readFileSync(history);
    await new SessionSummaryIndex(sessionsRoot, repository).reconcile();
    expect(repository.list()[0]).toMatchObject({ firstMessage: "x".repeat(500), modified: created });
    expect(repository.list()[0].name).toBeUndefined();
    expect(fs.readFileSync(file, "utf8")).not.toContain("private image");
    expect(fs.readFileSync(history)).toEqual(before);
  });

  it("isolates malformed files and retries them after they change", async () => {
    const invalid = sessionFile("invalid");
    fs.writeFileSync(invalid, "not json\n{}\n");
    sessionFile("good");
    const importer = new SessionSummaryIndex(sessionsRoot, repository);
    await importer.reconcile();
    expect(repository.list().map((session) => session.id)).toEqual(["good"]);
    sessionFile("invalid");
    await importer.reconcile();
    expect(repository.list().map((session) => session.id).sort()).toEqual(["good", "invalid"]);
  });
});
