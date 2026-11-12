import { createEffect, createSignal, Index, Show, onCleanup } from 'solid-js';
import type { FileDiff } from '../../lib/sessionDiff';
import type { ChangeSummary, FileChangeSummary } from '../../../shared/sessionChanges.ts';
import { getSessionChangeFile } from '../chat/api';
import { ApiError } from '../../lib/api';
import DisclosureChevron from '../../shared/ui/DisclosureChevron';
import DiffModeToggle from '../../shared/ui/DiffModeToggle';
import DiffStats from './DiffStats';
import DiffView from './DiffView';
import './ChangesTab.css';

function FileDiffSection(props: { file: FileChangeSummary; defaultExpanded: boolean; sessionId?: string; revision?: string; turn: number | null; onRefreshSummary?: () => void }) {
  const [expanded, setExpanded] = createSignal(props.defaultExpanded);
  const [detail, setDetail] = createSignal<FileDiff>();
  const [error, setError] = createSignal('');
  const [attempt, setAttempt] = createSignal(0);
  createEffect(() => {
    const open = expanded();
    const id = props.sessionId;
    const revision = props.revision;
    const path = props.file.path;
    const turn = props.turn;
    attempt();
    setDetail(undefined);
    setError('');
    if (!open || !id || !revision) return;
    let stale = false;
    getSessionChangeFile(id, path, revision, turn ?? undefined).then(result => {
      if (!stale) {
        if (result.file) setDetail(result.file);
        else setError('This file is no longer in the changes summary.');
      }
    }).catch(cause => {
      if (stale) return;
      setError(cause instanceof Error ? cause.message : 'Could not load diff.');
      if (cause instanceof ApiError && cause.status === 409) props.onRefreshSummary?.();
    });
    onCleanup(() => { stale = true; });
  });
  return (
    <div class="changes-file">
      <button class="changes-file-header" onClick={() => setExpanded((e) => !e)}>
        <DisclosureChevron expanded={expanded()} class="changes-file-chevron" />
        <span class="changes-file-path" title={props.file.path}>{props.file.path}</span>
        <span class="changes-file-stats">
          <span class="diff-stats-added">+{props.file.added}</span>
          <span class="diff-stats-deleted">-{props.file.deleted}</span>
        </span>
      </button>
      <Show when={expanded()}>
        <div class="changes-file-blocks">
          <Show when={error()}><div role="alert">{error()} <button onClick={() => setAttempt(value => value + 1)}>Retry</button></div></Show>
          <Show when={!detail() && !error()}><div role="status">Loading diff…</div></Show>
          <Index each={detail()?.blocks ?? []}>
            {(block) => <DiffView oldText={block().oldText} newText={block().newText} path={props.file.path} />}
          </Index>
        </div>
      </Show>
    </div>
  );
}

// Contents of the Changes tab: the session's (or one turn's) file diffs,
// reconstructed from edit/write tool calls (see lib/sessionDiff.ts).
export default function ChangesTab(props: {
  diff: ChangeSummary;
  sessionId?: string;
  revision?: string;
  onRefreshSummary?: () => void;
  pending?: boolean;
  turnFilter: number | null;
  onClearFilter: () => void;
}) {
  return (
    <div class="changes-tab" aria-busy={props.pending ? 'true' : 'false'}>
      <Show when={props.pending}><div class="changes-empty" role="status">Updating changes…</div></Show>
      <Show when={props.turnFilter != null}>
        <div class="changes-filter">
          <span class="changes-filter-label">For turn {props.turnFilter} only</span>
          <button class="changes-filter-clear" onClick={props.onClearFilter} title="Show whole session" aria-label="Clear turn filter">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
      </Show>
      <Show
        when={props.diff.files.length > 0}
        fallback={
          <div class="changes-empty" hidden={props.pending}>
            {props.turnFilter != null
              ? `No file changes in turn ${props.turnFilter}.`
              : 'No file changes in this session yet.'}
          </div>
        }
      >
        <div class="changes-summary">
          <DiffStats files={props.diff.files.length} added={props.diff.added} deleted={props.diff.deleted} />
          <DiffModeToggle />
        </div>
        <div class="changes-files">
          {/* Index (not For): the diff summaries are recomputed objects on
              every message-store change, so keying by identity would remount
              each file section (and its CodeMirror views) mid-stream. */}
          <Index each={props.diff.files}>
            {(file) => <FileDiffSection file={file()} sessionId={props.sessionId} revision={props.revision} turn={props.turnFilter} onRefreshSummary={props.onRefreshSummary} defaultExpanded={false} />}
          </Index>
        </div>
      </Show>
    </div>
  );
}
