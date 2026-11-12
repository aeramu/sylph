import { createSignal, createEffect, createMemo, Show } from 'solid-js';
import { renderMarkdown } from '../../lib/markdown';
import { highlightMarkdownCodeBlocks } from '../../lib/codeHighlight';
import DisclosureChevron from '../../shared/ui/DisclosureChevron';
import './ThinkingSection.css';

// Active reasoning starts open and auto-collapses when done, unless the
// reader explicitly chose its disclosure state.
export default function ThinkingSection(p: { text: string; active: boolean }) {
  const [expanded, setExpanded] = createSignal(p.active);
  let wasActive = p.active;
  let manuallyToggled = false;
  let contentRef: HTMLDivElement | undefined;

  createEffect(() => {
    if (wasActive && !p.active && !manuallyToggled) setExpanded(false);
    wasActive = p.active;
  });

  const text = createMemo(() => p.text);
  const markdown = createMemo(() => expanded()
    ? renderMarkdown(text(), { processThinkingTags: false }) : '');

  // Closed reasoning needs no parsing or layout work. Active reasoning is
  // rendered at the stream presentation cadence, without syntax parsing.
  createEffect(() => {
    if (!expanded()) return;
    void markdown();
    if (!p.active) highlightMarkdownCodeBlocks(contentRef);

    // The panel has its own bounded scroll area; follow its latest text.
    if (text() && p.active && contentRef) {
      contentRef.scrollTop = contentRef.scrollHeight;
    }
  });
  return (
    <div class={`thinking-block ${p.active ? 'active' : ''}`}>
      <div class="thinking-summary" onClick={() => { manuallyToggled = true; setExpanded(!expanded()); }}>
        <span class="thinking-summary-label">{p.active ? 'Thinking…' : 'Thought'}</span>
        <DisclosureChevron expanded={expanded()} class="thinking-chevron" />
      </div>
      <Show when={expanded()}>
        <div
          ref={contentRef}
          class={`thinking-content ${p.active ? 'active' : ''}`}
          innerHTML={markdown()}
        />
      </Show>
    </div>
  );
}
