import type { Server } from "http";
import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Redirect all Sylph store paths into a throwaway directory before importing
// the app, so exercising the real router never touches ~/.sylph.
const storeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sylph-app-test-"));
vi.mock("./config.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./config.ts")>()),
  SYLPH_DIR: storeRoot,
  PROJECTS_FILE: path.join(storeRoot, "projects.json"),
  SETTINGS_FILE: path.join(storeRoot, "settings.json"),
  SCHEDULES_FILE: path.join(storeRoot, "schedules.json"),
  SESSION_BINDINGS_FILE: path.join(storeRoot, "session-bindings.json"),
  SCRATCH_DIR: path.join(storeRoot, "scratch"),
  WORKTREES_DIR: path.join(storeRoot, "worktrees"),
}));

// The HTTP fixture has no Pi history: do not scan the developer's real sessions on project deletion.
vi.mock('./integrations/pi/sessionHistoryAdapter.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./integrations/pi/sessionHistoryAdapter.ts')>();
  return { ...actual, piSessionHistory: { ...actual.piSessionHistory, listAll: async () => [] } };
});

const { createApp } = await import("./app.ts");
const { storeAttachment } = await import('./features/attachments/attachmentStore.ts');
const { saveSessionBinding } = await import('./features/sessions/workspace/workspaceBindingRepository.ts');

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  server = createApp().listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind a TCP port");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  fs.rmSync(storeRoot, { recursive: true, force: true });
});

describe("HTTP application", () => {
  it("lists only owned metadata, even with no index or a changed history file", async () => {
    const cold = await fetch(`${baseUrl}/api/sessions`);
    expect(cold.status).toBe(200);
    expect(await cold.json()).toEqual({ sessions: [], indexing: true });
    const { getSessionSummaryRepository } = await import('./features/sessions/lifecycle/sessionSummaryRepository.ts');
    const repository = getSessionSummaryRepository();
    const history = path.join(storeRoot, 'list-only.jsonl');
    fs.writeFileSync(history, 'not conversation JSON: this must never be parsed by listing');
    repository.update('list-only', () => ({
      id: 'list-only', path: history, cwd: storeRoot, created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z', firstMessage: 'Saved preview', name: 'Saved title',
    }));
    const read = vi.spyOn(fs, 'readFileSync');
    try {
      const response = await fetch(`${baseUrl}/api/sessions`);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ sessions: [{ id: 'list-only', name: 'Saved title', firstMessage: 'Saved preview' }] });
      expect(read.mock.calls.some(([file]) => String(file).endsWith('.jsonl'))).toBe(false);
    } finally {
      read.mockRestore();
      repository.remove('list-only');
    }
  });

  it("serves project data through the composed router", async () => {
    const response = await fetch(`${baseUrl}/api/projects`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ projects: expect.any(Array) });
  });

  it("creates a named project without directories", async () => {
    const name = `Empty project ${Date.now()}`;
    const response = await fetch(`${baseUrl}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, directories: [] }),
    });
    expect(response.status).toBe(200);
    const project = await response.json() as { id: string; name: string; path: string; directories: unknown[] };
    expect(project).toMatchObject({ name, path: "", directories: [] });
    expect((await fetch(`${baseUrl}/api/projects/${encodeURIComponent(project.id)}`, { method: "DELETE" })).status).toBe(200);
  });

  it("compresses large API responses through the app middleware", async () => {
    const name = "Compression test ".repeat(200).trim();
    const res = await fetch(`${baseUrl}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept-Encoding": "gzip" },
      body: JSON.stringify({ name, directories: [] }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-encoding")).toBe("gzip");
    expect(res.headers.get("vary")).toContain("Accept-Encoding");
    const project = await res.json() as { id: string; name: string };
    expect(project.name).toBe(name);
    expect((await fetch(`${baseUrl}/api/projects/${project.id}`, { method: "DELETE" })).status).toBe(200);
  });

  it("keeps the real event stream uncompressed and immediately readable", async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(`${baseUrl}/api/stream`, {
        headers: { "Accept-Encoding": "gzip, br" }, signal: controller.signal,
      });
      expect(res.headers.get("content-encoding")).toBeNull();
      const reader = res.body!.getReader();
      try {
        const event = await reader.read();
        expect(new TextDecoder().decode(event.value)).toContain("connection_established");
      } finally {
        await reader.cancel();
      }
    } finally {
      clearTimeout(timeout);
      controller.abort();
    }
  });

  it("requires a project name when no directories are provided", async () => {
    const response = await fetch(`${baseUrl}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ directories: [] }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Project name is required without a directory" });
  });

  it("offers and creates a missing folder in the searched parent directory", async () => {
    const parentPath = fs.mkdtempSync(path.join(os.tmpdir(), "sylph-create-folder-test-"));
    try {
      const listResponse = await fetch(`${baseUrl}/api/fs/list?path=${encodeURIComponent(path.join(parentPath, "new workspace"))}`);
      expect(listResponse.status).toBe(200);
      expect(await listResponse.json()).toMatchObject({
        directories: [],
        currentPath: parentPath,
        createCandidate: { name: "new workspace", path: path.join(parentPath, "new workspace"), parentPath },
      });

      const response = await fetch(`${baseUrl}/api/fs/directories`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parentPath, name: "new workspace" }),
      });
      expect(response.status).toBe(201);
      expect(await response.json()).toEqual({ directory: { name: "new workspace", path: path.join(parentPath, "new workspace") } });
      expect(fs.statSync(path.join(parentPath, "new workspace")).isDirectory()).toBe(true);

      const duplicate = await fetch(`${baseUrl}/api/fs/directories`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parentPath, name: "new workspace" }),
      });
      expect(duplicate.status).toBe(409);
      expect(await duplicate.json()).toEqual({ error: "A folder with this name already exists" });
    } finally {
      fs.rmSync(parentPath, { recursive: true, force: true });
    }
  });

  it("rejects invalid new folder names", async () => {
    const response = await fetch(`${baseUrl}/api/fs/directories`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentPath: os.homedir(), name: "nested/folder" }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Folder name cannot contain path separators" });
  });

  it("creates and lists projectless schedules through the API", async () => {
    const runAt = new Date(Date.now() + 60_000).toISOString();
    const create = await fetch(`${baseUrl}/api/schedules`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "API reminder", prompt: "Prepare the reminder.", kind: "once", runAt, timezone: "UTC",
      }),
    });
    expect(create.status).toBe(201);
    const schedule = await create.json() as { id: string; projectId?: string; directoryId?: string };
    expect(schedule.projectId).toBeUndefined();
    expect(schedule.directoryId).toBeUndefined();

    const patch = await fetch(`${baseUrl}/api/schedules/${encodeURIComponent(schedule.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });
    expect(patch.status).toBe(200);
    expect(await patch.json()).toMatchObject({ id: schedule.id, enabled: false });

    const listed = await fetch(`${baseUrl}/api/schedules?scope=all`);
    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({ schedules: [{ id: schedule.id }] });
    expect((await fetch(`${baseUrl}/api/schedules/${encodeURIComponent(schedule.id)}`, { method: "DELETE" })).status).toBe(200);
  });

  it("rejects chat requests without a prompt or attachments before initializing a runtime", async () => {
    const response = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "prompt or attachments are required" });
  });

  it('downloads session attachments as original bytes without exposing other sessions or executable HTML', async () => {
    const sessionId = 'attachment-test-session';
    saveSessionBinding({ sessionId, workspaceKind: 'scratch', cwd: storeRoot });
    const content = '<html><script>alert(1)</script></html>';
    const stored = await storeAttachment(sessionId, { name: 'report.html', mimeType: 'text/html', size: Buffer.byteLength(content), data: Buffer.from(content).toString('base64') });
    const response = await fetch(`${baseUrl}${stored.attachment.url}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain('attachment;');
    expect(response.headers.get('content-type')).toContain('application/octet-stream');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await response.text()).toBe(content);
    expect((await fetch(`${baseUrl}/api/sessions/other/attachments/${stored.attachment.id}`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/api/sessions/${sessionId}/attachments/not-an-id`)).status).toBe(400);
  });

  it('rejects malformed uploaded files before initializing a chat runtime', async () => {
    const response = await fetch(`${baseUrl}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: 'hello', files: [{ name: 'report.pdf', mimeType: 'application/pdf', size: 100, data: 'YWJj' }] }) });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Attachment size does not match its data' });
  });

  it("returns 404 for unknown API routes instead of the SPA", async () => {
    expect((await fetch(`${baseUrl}/api/does-not-exist`)).status).toBe(404);
  });
});
