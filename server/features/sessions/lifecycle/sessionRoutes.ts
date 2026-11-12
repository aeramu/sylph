import express from "express";
import { asyncRoute } from "../../../platform/http/routeError.ts";
import { abortSession, acknowledgeSessionArtifact, getSessionDetail, getSessionContextDetails, getOlderSessionHistory, respondToSessionUi } from "./sessionDetailService.ts";
import { deleteSession, moveSessionToProject, renameSession, setSessionModel, setSessionPermissionMode } from "./sessionMutationService.ts";
import { listSessions } from "./sessionQueryService.ts";
import { getSessionSummaryRepository } from "./sessionSummaryRepository.ts";
import { getSessionChanges, getSessionChangeFile } from "./sessionChangesService.ts";

export function registerSessionRoutes(router: express.Router): void {
  router.post("/api/sessions/:sessionId/artifact-response", (req, res) => {
    const requestId = req.body?.id;
    if (typeof requestId !== "string") return res.status(400).json({ error: "id is required" });
    if (!acknowledgeSessionArtifact(String(req.params.sessionId), requestId)) return res.status(404).json({ error: "no pending artifact request for this id" });
    res.json({ ok: true });
  });
  router.post("/api/sessions/:sessionId/ui-response", asyncRoute(async (req, res) => {
    if (typeof req.body?.id !== "string") return res.status(400).json({ error: "id is required" });
    if (!await respondToSessionUi(String(req.params.sessionId), req.body)) return res.status(404).json({ error: "no pending request for this id" });
    res.json({ ok: true });
  }));
  router.get("/api/sessions", asyncRoute(async (req, res) => {
    const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
    res.json({ sessions: await listSessions({ projectId, unprojected: req.query.scope === "unprojected" }), indexing: !getSessionSummaryRepository().read().initialized });
  }));
  router.get("/api/sessions/:sessionId/context", asyncRoute(async (req, res) => res.json(await getSessionContextDetails(String(req.params.sessionId)))));
  router.get("/api/sessions/:sessionId/history", asyncRoute(async (req, res) => {
    if (typeof req.query.before !== "string" || !req.query.before) return res.status(400).json({ error: "before cursor is required" });
    res.json(await getOlderSessionHistory(String(req.params.sessionId), req.query.before));
  }));
  router.get("/api/sessions/:sessionId/changes", asyncRoute(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const sessionId = String(req.params.sessionId);
    if (req.query.file === undefined) return res.json(await getSessionChanges(sessionId));
    if (typeof req.query.file !== "string" || !req.query.file) return res.status(400).json({ error: "file is required" });
    const turn = req.query.turn === undefined ? undefined : Number(req.query.turn);
    if (turn !== undefined && (!Number.isSafeInteger(turn) || turn < 0)) return res.status(400).json({ error: "turn must be a nonnegative integer" });
    const revision = typeof req.query.revision === "string" ? req.query.revision : undefined;
    res.json(await getSessionChangeFile(sessionId, req.query.file, turn, revision));
  }));
  router.get("/api/sessions/:sessionId", asyncRoute(async (req, res) => res.json(await getSessionDetail(String(req.params.sessionId), req.query.history === "recent"))));
  router.patch("/api/sessions/:sessionId/name", asyncRoute(async (req, res) => res.json(await renameSession(String(req.params.sessionId), req.body?.name))));
  router.patch("/api/sessions/:sessionId/project", asyncRoute(async (req, res) => res.json(await moveSessionToProject(String(req.params.sessionId), req.body?.projectId))));
  router.patch("/api/sessions/:sessionId/permission-mode", asyncRoute(async (req, res) => res.json(await setSessionPermissionMode(String(req.params.sessionId), req.body?.permissionMode))));
  router.patch("/api/sessions/:sessionId/model", asyncRoute(async (req, res) => res.json(await setSessionModel(String(req.params.sessionId), req.body?.modelId, undefined, req.body?.thinkingLevel))));
  router.delete("/api/sessions/:sessionId", asyncRoute(async (req, res) => res.json(await deleteSession(String(req.params.sessionId)))));
  router.post("/api/sessions/:sessionId/abort", asyncRoute(async (req, res) => res.json(await abortSession(String(req.params.sessionId)))));
}
