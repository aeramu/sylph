import { createEffect, createMemo, For, Show } from 'solid-js';
import type { ChatMessage } from '../../types';
import { formatAttachmentSize } from '../../../shared/attachments';
import { renderMarkdown } from '../../lib/markdown';
import { highlightMarkdownCodeBlocks } from '../../lib/codeHighlight';
import ThinkingSection from './ThinkingSection';
import ToolGroup from './ToolGroup';
import ThinkingIndicator from './components/ThinkingIndicator';
import BackgroundJobCard from './components/BackgroundJobCard';
import './MessageBubble.css';

export default function MessageBubble(props: { msg: ChatMessage; sessionId?: string; onImageClick: (url: string) => void }) {
  // Timeline projections can change identity without changing content. Gate
  // innerHTML and highlighting on Markdown rather than the message wrapper.
  const content = createMemo(() => props.msg.content);
  const processThinkingTags = createMemo(() => props.msg.role !== 'assistant');
  const markdown = createMemo(() => renderMarkdown(content(), { processThinkingTags: processThinkingTags() }));
  let contentRef: HTMLDivElement | undefined;

  createEffect(() => {
    void markdown();
    // Replacing streaming innerHTML discards highlighted nodes. Parse code
    // only once the response settles, rather than again on every visual tick.
    if (!props.msg.isStreaming) highlightMarkdownCodeBlocks(contentRef);
  });

  if (props.msg.role === 'background-job') {
    return <BackgroundJobCard jobs={props.msg.backgroundJobs ?? []} sessionId={props.sessionId} />;
  }

  if (props.msg.role === 'compaction') {
    return (
      <details class="message-compaction">
        <summary>Context compacted <span>Earlier messages are preserved</span></summary>
        <Show when={props.msg.content}>
          <div class="message-compaction-summary" ref={contentRef} innerHTML={markdown()} />
        </Show>
      </details>
    );
  }

  if (props.msg.role === 'notification') {
    return (
      <div class={`chat-notification chat-notification-${props.msg.notifyType || 'info'}`}>
        <svg class="chat-notification-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="12" y1="16" x2="12" y2="12"></line>
          <line x1="12" y1="8" x2="12.01" y2="8"></line>
        </svg>
        <span class="chat-notification-text">{props.msg.content}</span>
      </div>
    );
  }

  return (
    <div class={`message ${props.msg.role}`}>
      <div class="message-bubble">
        <Show when={props.msg.role === 'user' && props.msg.steered}>
          <div class="message-steered-chip" title="Delivered while the agent was working">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M22 2 11 13"></path>
              <path d="M22 2 15 22 11 13 2 9 22 2"></path>
            </svg>
            <span>steered</span>
          </div>
        </Show>
        {props.msg.images && props.msg.images.length > 0 && (
          <div class="message-images">
            <For each={props.msg.images}>
              {(img) => (
                <button type="button" class="message-image-trigger" aria-label="View attachment" onClick={() => props.onImageClick(img.url)}>
                  <img src={img.url} class="message-image" alt="attachment" />
                </button>
              )}
            </For>
          </div>
        )}
        <Show when={props.msg.files?.length}>
          <div class="message-files">
            <For each={props.msg.files}>{(file) => (
              <a class="message-file" href={file.url?.match(/^\/api\/sessions\/[^/]+\/attachments\/[a-f0-9-]+$/) ? file.url : undefined} download={file.name} title={file.notice || file.name}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                <span class="message-file-details">
                  <span class="message-file-name">{file.name}</span>
                  <span class="message-file-meta">{formatAttachmentSize(file.size)}{file.mimeType === 'application/pdf' ? (file.delivery === 'native-pdf' ? ' · Native PDF' : file.delivery === 'text' ? ' · PDF text fallback' : ' · PDF') : ''}</span>
                  <Show when={file.notice}><span class="message-file-notice">{file.notice}</span></Show>
                </span>
              </a>
            )}</For>
          </div>
        </Show>
        <Show when={props.msg.role === 'assistant' && (props.msg.thinking || props.msg.isThinking)}>
          <ThinkingSection text={props.msg.thinking || ''} active={!!props.msg.isThinking} />
        </Show>
        <div
          ref={contentRef}
          class="message-content"
          innerHTML={markdown()}
        />

        <Show when={props.msg.errorMessage}>
          <div class="message-error">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0; margin-top: 2px;">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="12" y1="8" x2="12" y2="12"></line>
              <line x1="12" y1="16" x2="12.01" y2="16"></line>
            </svg>
            <span>{props.msg.errorMessage}</span>
          </div>
        </Show>

        <Show when={props.msg.tools?.length}>
          <ToolGroup items={(props.msg.tools ?? []).map((tool, index) => ({ id: `${props.msg.id}:tool:${tool.id ?? index}`, kind: 'tool' as const, tool }))} sessionId={props.sessionId} />
        </Show>

        <Show when={props.msg.isStreaming}><ThinkingIndicator /></Show>
      </div>
    </div>
  );
}
