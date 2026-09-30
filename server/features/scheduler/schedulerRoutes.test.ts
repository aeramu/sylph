import type { Server } from "node:http";
import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "sylph-scheduler-routes-test-"));
const schedulesFile = path.join(root, "schedules.json");
const projectsFile = path.join(root, "projects.json");
vi.mock("../../config.ts", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../config.ts")>(),
  SCHEDULES_FILE: schedulesFile,
  PROJECTS_FILE: projectsFile,
  SESSION_BINDINGS_FILE: path.join(root, "bindings.json"),
}));

const { registerSchedulerRoutes } = await import("./schedulerRoutes.ts");
const { saveSessionBinding } = await import("../sessions/workspace/workspaceBindingRepository.ts");
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerSchedulerRoutes(router);
  app.use(router);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind a TCP port");
  baseUrl = `http://127.0.0.1:${address.port}`;
});
beforeEach(() => {
  fs.writeFileSync(schedulesFile, "[]");
  fs.writeFileSync(projectsFile, JSON.stringify([
    { id: "project", name: "Product", directories: [{ id: "api", name: "API", path: root }] },
    { id: "empty", name: "Planning", directories: [] },
  ]));
});
afterAll(async () => {
  if (server?.listening) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  fs.rmSync(root, { recursive: true, force: true });
});

function create(input: Record<string, unknown> = {}) {
  return fetch(`${baseUrl}/api/schedules`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Review", prompt: "Review changes", kind: "cron", cron: "0 9 * * *", timezone: "UTC", ...input }),
  });
}

it("creates schedules from the form with persisted execution settings and project ownership", async () => {
  const response = await create({ projectId: "project", directoryId: "api", thinkingLevel: "high", permissionMode: "read-only" });
  expect(response.status).toBe(201);
  const schedule = await response.json() as any;
  expect(schedule).toMatchObject({ projectId: "project", directoryId: "api", thinkingLevel: "high", permissionMode: "read-only" });
  const listing = await fetch(`${baseUrl}/api/schedules?scope=all`);
  expect(await listing.json()).toMatchObject({ schedules: [schedule] });
  const patch = await fetch(`${baseUrl}/api/schedules/${schedule.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId: "project", thinkingLevel: "low", permissionMode: "ai" }),
  });
  expect(patch.status).toBe(200);
  expect(await patch.json()).toMatchObject({ thinkingLevel: "low", permissionMode: "ai" });
});

it("supports No Project and projects without directories", async () => {
  expect(await (await create()).json()).not.toHaveProperty("projectId");
  const schedule = await (await create({ projectId: "empty" })).json();
  expect(schedule).toMatchObject({ projectId: "empty" });
  expect(schedule).not.toHaveProperty("directoryId");
});

it("rejects invalid projects, starting directories, and execution settings", async () => {
  for (const input of [
    { projectId: "missing" }, { projectId: "project" }, { projectId: "project", directoryId: "missing" },
    { thinkingLevel: "invalid" }, { permissionMode: "unsafe" },
  ]) expect((await create(input)).status).toBe(400);
  const listing = await fetch(`${baseUrl}/api/schedules?scope=all`);
  expect(await listing.json()).toEqual({ schedules: [] });
});

it("keeps session-based creation tied to the creating chat", async () => {
  saveSessionBinding({ sessionId: "chat", workspaceKind: "directories", cwd: root, projectId: "project", directoryId: "api" });
  const response = await create({ sessionId: "chat", projectId: "empty", directoryId: "invented" });
  expect(await response.json()).toMatchObject({ projectId: "project", directoryId: "api" });
});
