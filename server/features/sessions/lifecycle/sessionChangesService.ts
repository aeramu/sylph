import { createHash } from 'node:crypto';
import { computeSessionDiffs, emptyDiffSummary, type DiffSummary, type SessionDiffs } from '../../../../shared/sessionDiff.ts';
import { changesInputs } from '../../../../shared/sessionChangesInputs.ts';
import type { ChangeSummary, SessionChanges } from '../../../../shared/sessionChanges.ts';
import { conflict } from '../../../platform/http/errors.ts';
import { readSessionHistory } from './sessionDetailService.ts';

const cache = new Map<string, { revision: string; diffs: SessionDiffs; bytes: number }>();
const MAX_CACHE_BYTES = 32 * 1024 * 1024;


function summary(diff: DiffSummary): ChangeSummary {
  return { added: diff.added, deleted: diff.deleted,
    files: diff.files.map(({ path, added, deleted }) => ({ path, added, deleted })) };
}

async function sessionDiffs(sessionId: string) {
  const inputs = changesInputs(await readSessionHistory(sessionId));
  const revision = createHash('sha256').update(JSON.stringify(inputs)).digest('base64url');
  const cached = cache.get(sessionId);
  if (cached?.revision === revision) {
    cache.delete(sessionId);
    cache.set(sessionId, cached);
    return cached;
  }
  const diffs = computeSessionDiffs(inputs);
  const bytes = Buffer.byteLength(JSON.stringify([diffs.session, [...diffs.turns]]));
  const value = { revision, diffs, bytes };
  cache.delete(sessionId);
  if (bytes <= MAX_CACHE_BYTES) cache.set(sessionId, value);
  let total = [...cache.values()].reduce((sum, entry) => sum + entry.bytes, 0);
  while (cache.size > 20 || total > MAX_CACHE_BYTES) {
    const key = cache.keys().next().value!;
    total -= cache.get(key)!.bytes;
    cache.delete(key);
  }
  return value;
}

export async function getSessionChanges(sessionId: string): Promise<SessionChanges> {
  const { revision, diffs } = await sessionDiffs(sessionId);
  return { revision, session: summary(diffs.session),
    turns: [...diffs.turns].map(([turn, diff]) => ({ turn, summary: summary(diff) })) };
}

export async function getSessionChangeFile(sessionId: string, path: string, turn?: number, expectedRevision?: string) {
  const { revision, diffs } = await sessionDiffs(sessionId);
  if (expectedRevision && revision !== expectedRevision) conflict('File changes updated. Refresh the changes summary and try again.');
  const diff = turn === undefined ? diffs.session : diffs.turns.get(turn) ?? emptyDiffSummary();
  return { revision, file: diff.files.find(file => file.path === path) ?? null };
}
