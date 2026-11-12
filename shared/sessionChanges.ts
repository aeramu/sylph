export interface FileChangeSummary { path: string; added: number; deleted: number }
export interface ChangeSummary { files: FileChangeSummary[]; added: number; deleted: number }
export interface SessionChanges {
  revision: string;
  session: ChangeSummary;
  turns: Array<{ turn: number; summary: ChangeSummary }>;
}
