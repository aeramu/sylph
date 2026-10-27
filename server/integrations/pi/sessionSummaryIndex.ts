import { createReadStream, type Stats } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { SessionSummaryRepository, getSessionSummaryRepository } from "../../features/sessions/lifecycle/sessionSummaryRepository.ts";
import { applySummaryEntry, summaryFromHeader } from "../../features/sessions/lifecycle/sessionSummaryProjection.ts";
import type { SessionSummary } from "../../features/sessions/lifecycle/sessionSummaryTypes.ts";
import { getSessionBindings } from "../../features/sessions/workspace/workspaceBindingRepository.ts";
import { parseWorkspaceMetadata, reconcileSessionBinding, SYLPH_WORKSPACE_ENTRY_TYPE, type SylphWorkspaceMetadata } from "../../features/sessions/workspace/piSessionMetadata.ts";

export function sessionFileSignature(info: Stats): string {
  return `${info.size}:${info.mtimeMs}:${info.ctimeMs}:${info.ino}`;
}

/** Recovery/import only. Neither the list API nor live updates call this. */
export async function readSessionForImport(file: string, fallbackModified: string): Promise<{ summary: SessionSummary | null; workspace?: SylphWorkspaceMetadata }> {
  const input = createReadStream(file, { encoding: "utf8" });
  const lines = createInterface({ input, crlfDelay: Infinity });
  let summary: SessionSummary | undefined;
  let workspace: SylphWorkspaceMetadata | undefined;
  try {
    for await (const line of lines) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (!entry || typeof entry !== "object") continue;
      if (!summary) {
        summary = summaryFromHeader(entry, file, fallbackModified);
        if (!summary) return { summary: null };
      } else {
        summary = applySummaryEntry(summary, entry);
        if (entry.type === "custom" && entry.customType === SYLPH_WORKSPACE_ENTRY_TYPE) workspace = parseWorkspaceMetadata(entry.data) ?? workspace;
      }
    }
    return { summary: summary ?? null, workspace };
  } finally { lines.close(); input.destroy(); }
}

async function filesIn(directory: string): Promise<string[] | undefined> {
  try { return (await readdir(directory)).filter((file) => file.endsWith(".jsonl")).map((file) => path.join(directory, file)); }
  catch { return undefined; }
}

export interface SessionImportOptions {
  sessionFiles?: () => string[];
  isActive?: (sessionId: string) => boolean;
  onWorkspace?: (summary: SessionSummary, workspace: SylphWorkspaceMetadata) => void;
  readSession?: typeof readSessionForImport;
  recoverWorkspace?: boolean;
}

/** Background-only discovery and reconciliation of external/legacy histories. */
export class SessionSummaryIndex {
  private readonly sessionsRoot: string;
  private readonly repository: SessionSummaryRepository;
  private readonly options: SessionImportOptions;
  private pending: Promise<void> | undefined;
  private firstImport = true;

  constructor(sessionsRoot: string, repository: SessionSummaryRepository, options: SessionImportOptions = {}) {
    this.sessionsRoot = sessionsRoot;
    this.repository = repository;
    this.options = options;
  }

  reconcile(): Promise<void> {
    if (!this.pending) this.pending = this.importSessions().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async importSessions(): Promise<void> {
    const before = this.repository.read();
    const files = new Set([...Object.keys(before.sources), ...(this.options.sessionFiles?.() ?? []).map((file) => path.resolve(file))]);
    const sessionIdByPath = new Map(Object.values(before.sessions).map((session) => [session.path, session.id]));
    const recoverWorkspace = this.firstImport && this.options.recoverWorkspace;
    try {
      const roots = (await readdir(this.sessionsRoot, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory() || entry.isSymbolicLink()).map((entry) => path.join(this.sessionsRoot, entry.name));
      for (const root of roots) {
        const found = await filesIn(root);
        if (found) for (const file of found) files.add(file);
      }
    } catch { /* custom bound stores still work without a global Pi store */ }
    // Newest filenames first so recovery progressively fills the recent chats.
    const candidates = [...files].sort((a, b) => path.basename(b).localeCompare(path.basename(a)));
    const missing = new Set<string>();
    let batch: Array<{ file: string; signature: string; summary: SessionSummary | null; workspace?: SylphWorkspaceMetadata }> = [];
    const publish = () => {
      const accepted = new Set(this.repository.importBatch(batch, before.revision));
      for (const entry of batch) {
        if (entry.summary && entry.workspace && accepted.has(entry.summary.id)) this.options.onWorkspace?.(entry.summary, entry.workspace);
      }
      batch = [];
    };
    let next = 0;
    const worker = async () => {
      while (next < candidates.length) {
        const file = candidates[next++];
        const id = before.sources[file]?.sessionId ?? sessionIdByPath.get(file);
        if (id && this.options.isActive?.(id)) continue;
        try {
          const info = await stat(file);
          if (!info.isFile()) continue;
          const signature = sessionFileSignature(info);
          if (!recoverWorkspace && before.sources[file]?.signature === signature) continue;
          const result = await (this.options.readSession ?? readSessionForImport)(file, info.mtime.toISOString());
          // Never publish a partial snapshot of an actively changing file.
          if (sessionFileSignature(await stat(file)) !== signature) continue;
          if (result.summary && this.options.isActive?.(result.summary.id)) continue;
          batch.push({ file, signature, ...result });
          if (batch.length >= 10) publish();
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") missing.add(file);
          // A malformed/unreadable file must not hide the rest.
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(2, candidates.length) }, worker));
    publish();
    this.repository.removeMissingSources([...missing], before.revision);
    this.repository.finishImport();
    this.firstImport = false;
  }
}

/** Stamp our own writes after Pi persists them; no conversation content reads. */
export async function noteManagedSessionFile(sessionId: string, file: string, repository: SessionSummaryRepository = getSessionSummaryRepository()): Promise<void> {
  const revision = repository.read().sessions[sessionId]?.revision;
  if (revision === undefined) return;
  try {
    const info = await stat(file);
    repository.noteSource(file, { signature: sessionFileSignature(info), sessionId }, revision);
  } catch { /* new sessions may not have flushed their first assistant message yet */ }
}

export function startSessionSummarySync(isActive: (sessionId: string) => boolean): () => void {
  const importer = new SessionSummaryIndex(path.join(getAgentDir(), "sessions"), getSessionSummaryRepository(), {
    sessionFiles: () => getSessionBindings().flatMap((binding) => binding.sessionFile ? [binding.sessionFile] : []),
    isActive,
    recoverWorkspace: getSessionBindings().length === 0,
    onWorkspace: (summary, workspace) => reconcileSessionBinding({
      getSessionId: () => summary.id,
      getSessionFile: () => summary.path,
      getEntries: () => [{ type: "custom", customType: SYLPH_WORKSPACE_ENTRY_TYPE, data: workspace }],
    }),
  });
  const refresh = () => { void importer.reconcile().catch((error) => console.warn("[sessions] Background import failed:", error)); };
  const initial = setImmediate(refresh);
  const timer = setInterval(refresh, 30_000);
  timer.unref();
  return () => { clearImmediate(initial); clearInterval(timer); };
}
