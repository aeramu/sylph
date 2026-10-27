import path from "node:path";
import { SYLPH_DIR } from "../../../config.ts";
import { JsonFileStore } from "../../../platform/filesystem/jsonFileStore.ts";
import { broadcast } from "../../../platform/events/sseHub.ts";
import type { SessionSummary, SessionSummaryDocument, SessionSummarySource } from "./sessionSummaryTypes.ts";

function emptyDocument(): SessionSummaryDocument {
  return { version: 2, revision: 0, initialized: false, sessions: {}, sources: {}, deleted: {} };
}

function validSummary(value: any): value is SessionSummary {
  return value && typeof value.id === "string" && typeof value.path === "string" && typeof value.cwd === "string"
    && typeof value.created === "string" && typeof value.modified === "string" && typeof value.firstMessage === "string";
}

function normalize(value: any): SessionSummaryDocument {
  const document = emptyDocument();
  if (value?.version === 2) {
    document.revision = Number.isSafeInteger(value.revision) ? value.revision : 0;
    document.initialized = value.initialized === true;
    for (const [id, row] of Object.entries(value.sessions ?? {})) {
      if (validSummary(row) && id === row.id) document.sessions[id] = { ...row, revision: Number.isSafeInteger((row as any).revision) ? (row as any).revision : 0 };
    }
    for (const [file, source] of Object.entries(value.sources ?? {}) as [string, any][]) {
      if (source && typeof source.signature === "string") document.sources[file] = { signature: source.signature, ...(typeof source.sessionId === "string" ? { sessionId: source.sessionId } : {}) };
    }
    for (const [id, revision] of Object.entries(value.deleted ?? {})) {
      if (Number.isSafeInteger(revision)) document.deleted[id] = revision as number;
    }
  } else if (value?.version === 1) {
    // Upgrade the previous file cache using metadata alone. No JSONL reads,
    // even on the first request after deploying the new index.
    for (const [file, entry] of Object.entries(value.files ?? {}) as [string, any][]) {
      if (!entry || typeof entry.signature !== "string") continue;
      if (validSummary(entry.summary)) {
        const { id, path, cwd, name, created, modified, firstMessage } = entry.summary;
        document.sessions[id] = { id, path, cwd, name, created, modified, firstMessage: firstMessage === "(no messages)" ? "" : firstMessage, revision: 0 };
        document.sources[file] = { signature: entry.signature, sessionId: id };
      } else if (entry.summary === null) document.sources[file] = { signature: entry.signature };
    }
  }
  return document;
}

/** Sylph-owned list metadata. Listing never touches conversation files. */
export class SessionSummaryRepository {
  private readonly store: JsonFileStore<SessionSummaryDocument>;
  private readonly onChange: () => void;

  constructor(file: string, onChange: () => void = () => {}) {
    this.store = new JsonFileStore({ filePath: file, defaultValue: emptyDocument, normalize });
    this.onChange = onChange;
  }

  read(): SessionSummaryDocument { return this.store.read(); }

  list(): SessionSummary[] {
    return Object.values(this.read().sessions).map(({ revision: _revision, ...summary }) => summary);
  }

  update(id: string, update: (existing: SessionSummary | undefined) => SessionSummary | undefined): void {
    const document = this.read();
    const existing = document.sessions[id];
    const { revision: _revision, ...previous } = existing ?? {};
    const summary = update(existing ? previous as SessionSummary : undefined);
    if (!summary) return;
    if (existing && JSON.stringify(previous) === JSON.stringify(summary)) return;
    document.sessions[id] = { ...summary, revision: ++document.revision };
    delete document.deleted[id];
    this.store.write(document);
    this.onChange();
  }

  /** Workspace/project mutations must also invalidate in-flight imports. */
  touch(id: string): void {
    const document = this.read();
    if (!document.sessions[id]) return;
    document.sessions[id].revision = ++document.revision;
    this.store.write(document);
    this.onChange();
  }

  remove(id: string): void {
    const document = this.read();
    delete document.sessions[id];
    for (const [file, source] of Object.entries(document.sources)) {
      if (source.sessionId === id) delete document.sources[file];
    }
    document.deleted[id] = ++document.revision;
    this.store.write(document);
    this.onChange();
  }

  /** Ignore stale background work if a live edit or deletion won the race. */
  importBatch(entries: Array<{ file: string; signature: string; summary: SessionSummary | null }>, baseline: number): string[] {
    const document = this.read();
    const accepted: string[] = [];
    for (const { file, signature, summary } of entries) {
      const id = summary?.id ?? document.sources[file]?.sessionId;
      if (id && ((document.sessions[id]?.revision ?? 0) > baseline || (document.deleted[id] ?? 0) > baseline)) continue;
      document.sources[file] = { signature, ...(summary ? { sessionId: summary.id } : {}) };
      if (summary) {
        document.sessions[summary.id] = { ...summary, revision: ++document.revision };
        delete document.deleted[summary.id];
        accepted.push(summary.id);
      } else if (id && document.sessions[id]?.path === file) delete document.sessions[id];
    }
    if (entries.length) { this.store.write(document); this.onChange(); }
    return accepted;
  }

  noteSource(file: string, source: SessionSummarySource, expectedRevision: number): void {
    const document = this.read();
    if (!source.sessionId || document.sessions[source.sessionId]?.revision !== expectedRevision) return;
    document.sources[file] = source;
    this.store.write(document);
  }

  removeMissingSources(files: string[], baseline: number): void {
    if (!files.length) return;
    const document = this.read();
    for (const file of files) {
      const id = document.sources[file]?.sessionId;
      if (id && (document.sessions[id]?.revision ?? 0) > baseline) continue;
      delete document.sources[file];
      if (id && document.sessions[id]?.path === file) delete document.sessions[id];
    }
    this.store.write(document);
    this.onChange();
  }

  finishImport(): void {
    const document = this.read();
    if (!document.initialized) { document.initialized = true; this.store.write(document); this.onChange(); }
  }
}

let repository: SessionSummaryRepository | undefined;
export function getSessionSummaryRepository(): SessionSummaryRepository {
  return repository ??= new SessionSummaryRepository(
    path.join(SYLPH_DIR, "session-summaries.json"),
    () => broadcast({ type: "session_list_updated" }),
  );
}
