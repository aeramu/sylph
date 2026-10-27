import { createSignal, createEffect, Show } from 'solid-js';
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

  // The thinking panel has its own bounded scroll area (max-height), so the
  // outer messages-area can't follow its growth. While actively thinking,
  // keep its inner view pinned to the latest token.
  createEffect(() => {
    void p.text;
    highlightMarkdownCodeBlocks(contentRef);

    if (p.text && p.active && contentRef) {
      // Track p.text for reactivity; keep the bounded panel pinned to its
      // latest line as thinking streams in.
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
          innerHTML={renderMarkdown(p.text, { processThinkingTags: false })}
        />
      </Show>
    </div>
  );
}
