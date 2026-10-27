export interface SessionSummary {
  id: string;
  path: string;
  cwd: string;
  name?: string;
  created: string;
  modified: string;
  firstMessage: string;
}

export interface SessionSummaryRow extends SessionSummary {
  revision: number;
}

export interface SessionSummarySource {
  signature: string;
  sessionId?: string;
}

export interface SessionSummaryDocument {
  version: 2;
  revision: number;
  initialized: boolean;
  sessions: Record<string, SessionSummaryRow>;
  sources: Record<string, SessionSummarySource>;
  deleted: Record<string, number>;
}
