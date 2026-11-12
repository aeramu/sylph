import { createMemo, For, Show } from 'solid-js';
import type { ChatMessage } from '../../../types';
import { groupToolMessages } from '../../../lib/toolGroups';
import DiffStats from '../../changes/DiffStats';
import MessageBubble from '../MessageBubble';
import ToolGroup from '../ToolGroup';
import ThinkingIndicator from './ThinkingIndicator';

export interface TurnChip { turn: number; files: number; added: number; deleted: number }

export default function MessageTimeline(props: {
  messages: readonly ChatMessage[];
  processing: boolean;
  sessionId?: string;
  onScroll: (event: Event) => void;
  onImageClick: (url: string) => void;
  turnChipFor: (index: number) => TurnChip | null;
  onOpenTurn: (turn: number) => void;
  areaRef: (element: HTMLDivElement) => void;
  endRef?: (element: HTMLDivElement) => void;
  contentRef?: (element: HTMLDivElement) => void;
  loading?: boolean;
  loadError?: string;
  onRetry?: () => void;
  hasOlder?: boolean;
  loadingOlder?: boolean;
  olderError?: string;
  onLoadOlder?: () => void;
  showJumpToLatest?: boolean;
  onJumpToLatest?: () => void;
}) {
  const groups = createMemo(() => new Map(groupToolMessages(props.messages, index => !!props.turnChipFor(index))
    .map(group => [group.id, group])));
  const groupIds = createMemo(() => [...groups().keys()]);
  return <div class="messages-viewport">
    <div class="messages-area" ref={props.areaRef} onScroll={props.onScroll}>
      <div class="messages-content" ref={props.contentRef} aria-busy={props.loading ? 'true' : 'false'}>
        <Show when={props.loading}><div class="history-loading" role="status">Loading conversation…</div></Show>
        <Show when={props.loadError}><div class="history-error" role="alert">{props.loadError} <button onClick={props.onRetry}>Retry</button></div></Show>
        <Show when={!props.loading && props.hasOlder}>
          <div class="history-pagination">
            <button onClick={props.onLoadOlder} disabled={props.loadingOlder}>
              {props.loadingOlder ? 'Loading older messages…' : 'Load older messages'}
            </button>
            <Show when={props.olderError}><div role="alert">{props.olderError}</div></Show>
          </div>
        </Show>
        <For each={groupIds()}>{id => {
          const group = () => groups().get(id)!;
          const message = () => { const row = group(); return row.kind === 'message' ? row.message : undefined; };
          const items = () => { const row = group(); return row.kind === 'work' ? row.items : []; };
          const chip = () => { const row = group(); return row.kind === 'turn' ? props.turnChipFor(row.index) : null; };
          return <div data-scroll-id={id}>
            <Show when={message()}>{value => <MessageBubble msg={value()} sessionId={props.sessionId} onImageClick={props.onImageClick}/>}</Show>
            <Show when={items().length}><ToolGroup items={items()} sessionId={props.sessionId}/></Show>
            <Show when={chip()} keyed>{value => <div class="turn-diff-row">
              <button class="diff-stats-chip" onClick={() => props.onOpenTurn(value.turn)} title={`Show file changes from turn ${value.turn}`}>
                <DiffStats files={value.files} added={value.added} deleted={value.deleted}/>
              </button>
            </div>}</Show>
          </div>;
        }}</For>
        <Show when={props.processing && !props.messages.find((message) => message.isStreaming)}>
          <div class="message assistant"><div class="message-bubble"><ThinkingIndicator /></div></div>
        </Show>
        <div ref={props.endRef}/>
      </div>
    </div>
    <Show when={props.showJumpToLatest}>
      <button class="jump-to-latest" onClick={props.onJumpToLatest} title="Return to the latest message">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14m-6-6 6 6 6-6" /></svg>
        Jump to latest
      </button>
    </Show>
  </div>;
}
