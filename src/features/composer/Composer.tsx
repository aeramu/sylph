import { createSignal, createEffect, createMemo, Show, on, onCleanup, onMount } from 'solid-js';
import type { Attachment, CommandInfo, ContextInfo, FileMentionInfo, ModelOption, PermissionMode, ReviewCommentAttachment, ThinkingLevel, ThinkingLevelOption } from '../../types';
import CustomSelect, { type CustomSelectApi } from '../../shared/ui/CustomSelect';
import ContextIndicator from './ContextIndicator';
import { createMobileLayout } from '../../lib/mobileLayout';
import MobileControls from './components/MobileControls';
import { createMentionSearch, type ActiveMention } from '../../lib/mentionSearch';
import AttachmentList from './components/AttachmentList';
import ReviewCommentList from './components/ReviewCommentList';
import AutocompletePopup from './components/AutocompletePopup';
import ThinkingSelector from './components/ThinkingSelector';
import PermissionModeSelector from './components/PermissionModeSelector';
import { createAttachments } from './createAttachments';
import { createSpeechInput } from './createSpeechInput';
import { detectActiveMention, filterCommands, formatMention, highlightMentions } from './createAutocomplete';
import './Composer.css';

// Built-in slash commands handled locally by the composer (they run a UI
// action instead of being sent to the agent). Their `run` is filled in below.
interface BuiltinCommand extends CommandInfo { builtin: true; acceptsArguments?: boolean; run: (args?: string) => void }

// Imperative surface the extension UI bridge needs (setEditorText / pasteToEditor).
export interface ComposerApi {
  setText: (text: string) => void;
  pasteText: (text: string) => void;
  focus: () => void;
  addFiles: (fileList: FileList | File[]) => Promise<void>;
}

export default function Composer(props: {
  isConnected: boolean;
  isProcessing: boolean;
  disabled: boolean;
  commands: CommandInfo[];
  projectId?: string;
  directoryId?: string;
  sessionId?: string;
  draftKey: string;
  draftText: string;
  onDraftChange: (text: string) => void;
  models: ModelOption[];
  selectedModel: string;
  onSelectModel: (id: string) => void;
  thinkingLevels: ThinkingLevelOption[];
  selectedThinkingLevel: ThinkingLevel;
  onSelectThinkingLevel: (level: ThinkingLevel) => void;
  permissionMode: PermissionMode;
  onSelectPermissionMode: (mode: PermissionMode) => void;
  contextInfo?: ContextInfo | null;
  reviewComments: ReviewCommentAttachment[];
  onRemoveReviewComment: (id: string) => void;
  onSubmit: (text: string, attachments: Attachment[], reviewComments: ReviewCommentAttachment[]) => void;
  onStop: () => void;
  onAddFolder?: () => void;
  onLogin?: (provider?: string) => void;
  api?: (api: ComposerApi) => void;
}) {
  const [input, setInput] = createSignal(props.draftText);
  const {
    attachments, error: attachmentError, isReading: isReadingAttachments, isDragOver, addFiles, remove: removeAttachment, take: takeAttachments,
    handleFileInput, handlePaste, handleDrop, handleDragEnter, handleDragLeave,
  } = createAttachments(() => props.draftKey);
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  const [caretPos, setCaretPos] = createSignal<number | null>(null);
  const [activeMention, setActiveMention] = createSignal<ActiveMention | null>(null);
  // Input value the command popup was Escape-dismissed at; cleared as soon as
  // the text changes so the popup reappears on further typing.
  const [dismissedCommand, setDismissedCommand] = createSignal<string | null>(null);
  const {
    results: mentionResults,
    loading: isMentionLoading,
    clear: clearMentionResults,
    suppressNext: suppressNextMentionRequest,
  } = createMentionSearch(activeMention, () => props.projectId, () => props.sessionId, () => props.directoryId);
  let fileInputRef: HTMLInputElement | undefined;
  let textareaRef: HTMLTextAreaElement | undefined;
  let highlightRef: HTMLDivElement | undefined;
  let commandListRef: HTMLDivElement | undefined;
  let thinkingSliderRef: HTMLDivElement | undefined;
  let thinkingSliderInputRef: HTMLInputElement | undefined;
  let modelSelectApi: CustomSelectApi | undefined;
  let skipNextMentionSync = false;
  const mobile = createMobileLayout();
  let composerRoot: HTMLDivElement | undefined;
  const [editing, setEditing] = createSignal(false);
  const compact = () => mobile() && !editing();
  const focusComposer = (event: FocusEvent) => {
    if (event.target === textareaRef) setEditing(true);
  };
  const blurComposer = (event: FocusEvent) => {
    if (event.relatedTarget instanceof Node && composerRoot?.contains(event.relatedTarget)) return;
    requestAnimationFrame(() => {
      if (!composerRoot?.contains(document.activeElement)) setEditing(false);
    });
  };
  // A phone can dismiss its keyboard without blurring the textarea. Detect
  // the viewport returning to its pre-keyboard height as well as normal blur.
  onMount(() => {
    const viewport = window.visualViewport;
    let fullHeight = viewport?.height ?? window.innerHeight;
    let keyboardWasOpen = false;
    const resize = () => {
      const height = viewport?.height ?? window.innerHeight;
      fullHeight = Math.max(fullHeight, height);
      if (!mobile()) return;
      if (fullHeight - height > 120) keyboardWasOpen = true;
      else if (keyboardWasOpen && fullHeight - height < 60) {
        keyboardWasOpen = false;
        setEditing(false);
        if (document.activeElement === textareaRef) textareaRef?.blur();
      }
    };
    viewport?.addEventListener('resize', resize);
    onCleanup(() => viewport?.removeEventListener('resize', resize));
  });
  let openMobile: ((panel: 'models' | 'settings') => void) | undefined;

  // Match the visible field to its mention mirror, including on mobile
  // Safari versions without field-sizing: content.
  createEffect(() => {
    const field = textareaRef;
    if (!field || !mobile()) return;
    compact();
    const fit = () => {
      const top = field.scrollTop;
      field.style.height = 'auto';
      field.style.height = `${field.scrollHeight}px`;
      field.scrollTop = compact() ? 0 : top;
      if (highlightRef) highlightRef.scrollTop = field.scrollTop;
    };
    let width = field.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width !== field.clientWidth) { width = field.clientWidth; fit(); }
    });
    observer.observe(field);
    createEffect(() => { input(); fit(); });
    onCleanup(() => { observer.disconnect(); field.style.removeProperty('height'); });
  });

  const updateInput = (text: string) => {
    setInput(text);
    props.onDraftChange(text);
  };

  const speechInput = createSpeechInput({
    input,
    updateInput,
    updateTextarea: (text) => {
      if (!textareaRef) return;
      textareaRef.value = text;
      textareaRef.setSelectionRange(text.length, text.length);
    },
    focus: () => textareaRef?.focus(),
  });
  const { isListening, isStarting: isStartingVoice, error: voiceError, supported: voiceInputSupported, toggle: toggleVoiceInput, cancel: cancelVoiceInput } = speechInput;

  createEffect(on(
    () => props.draftKey,
    () => {
      cancelVoiceInput();
      speechInput.resetError();
      const text = props.draftText;
      setInput(text);
      if (textareaRef) textareaRef.value = text;
    },
  ));

  const builtinCommands: BuiltinCommand[] = [
    {
      name: 'model',
      source: 'built-in',
      description: 'Switch the active model',
      builtin: true,
      run: () => mobile() ? openMobile?.('models') : modelSelectApi?.open(),
    },
    {
      name: 'thinking',
      source: 'built-in',
      description: 'Set the thinking level',
      builtin: true,
      run: () => mobile() ? openMobile?.('settings') : setIsThinkingSliderOpen(true),
    },
    {
      name: 'login',
      source: 'built-in',
      description: 'Log in to a model provider',
      builtin: true,
      acceptsArguments: true,
      run: (provider) => props.onLogin?.(provider?.trim() || undefined),
    },
  ];
  const isBuiltin = (cmd: CommandInfo): cmd is BuiltinCommand => (cmd as BuiltinCommand).builtin === true;

  const selectedThinkingIndex = () => {
    const index = props.thinkingLevels.findIndex((level) => level.value === props.selectedThinkingLevel);
    return index >= 0 ? index : 0;
  };

  const selectedThinkingLabel = () =>
    props.thinkingLevels.find((level) => level.value === props.selectedThinkingLevel)?.label
    || props.selectedThinkingLevel;

  const selectThinkingIndex = (index: number) => {
    const level = props.thinkingLevels[index];
    if (level) props.onSelectThinkingLevel(level.value);
  };

  const [draggedThinkingIndex, setDraggedThinkingIndex] = createSignal<number | null>(null);
  const nearestThinkingIndex = (rawIndex: number) => {
    const lastIndex = Math.max(props.thinkingLevels.length - 1, 0);
    return Math.max(0, Math.min(lastIndex, Math.round(rawIndex)));
  };

  const updateThinkingSlider = (rawIndex: number) => {
    setDraggedThinkingIndex(rawIndex);
    const index = nearestThinkingIndex(rawIndex);
    if (index !== selectedThinkingIndex()) selectThinkingIndex(index);
  };

  const commitThinkingSlider = (rawIndex: number) => {
    selectThinkingIndex(nearestThinkingIndex(rawIndex));
    setDraggedThinkingIndex(null);
  };

  const [isThinkingSliderOpen, setIsThinkingSliderOpen] = createSignal(false);

  const handleThinkingSliderOutside = (e: MouseEvent) => {
    if (thinkingSliderRef && !thinkingSliderRef.contains(e.target as Node)) {
      setIsThinkingSliderOpen(false);
    }
  };

  const handleThinkingSliderKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') setIsThinkingSliderOpen(false);
  };

  onMount(() => {
    document.addEventListener('mousedown', handleThinkingSliderOutside);
    document.addEventListener('keydown', handleThinkingSliderKeyDown);
  });

  onCleanup(() => {
    document.removeEventListener('mousedown', handleThinkingSliderOutside);
    document.removeEventListener('keydown', handleThinkingSliderKeyDown);
    cancelVoiceInput();
  });

  createEffect(() => {
    if (!isThinkingSliderOpen()) {
      setDraggedThinkingIndex(null);
      return;
    }
    requestAnimationFrame(() => thinkingSliderInputRef?.focus());
  });

  props.api?.({
    setText: (text) => {
      if (textareaRef) textareaRef.value = text;
      updateInput(text);
    },
    pasteText: (text) => {
      if (!textareaRef) return;
      const cur = textareaRef.value;
      const pos = textareaRef.selectionStart;
      const pasted = cur.slice(0, pos) + text + cur.slice(textareaRef.selectionEnd);
      textareaRef.value = pasted;
      updateInput(pasted);
      textareaRef.focus();
    },
    focus: () => textareaRef?.focus(),
    addFiles,
  });

  const updateActiveMention = (text = input(), rawPos = textareaRef?.selectionStart ?? caretPos() ?? text.length) => {
    const next = detectActiveMention(text, rawPos);
    if (!next) {
      setActiveMention((prev) => prev === null ? prev : null);
      return;
    }

    // Arrow-key navigation fires keyup/caret sync even though the mention did
    // not change. Returning the existing object prevents Solid from treating it
    // as a new mention, which would re-query /api/fs/files and reset selection.
    setActiveMention((prev) => (
      prev && prev.query === next.query && prev.start === next.start && prev.end === next.end
        ? prev
        : next
    ));
  };

  const filteredMentions = createMemo(() => activeMention() ? mentionResults() : null);

  const mentionEmptyText = () => {
    if (!props.projectId) return 'Select a project to mention files';
    if (isMentionLoading()) return 'Searching files…';
    return 'No matching files';
  };

  const filteredCommands = createMemo(() => {
    if (activeMention()) return null;
    const text = input();
    if (dismissedCommand() === text) return null;
    return filterCommands(text, [...builtinCommands, ...props.commands]);
  });

  // The mirror paints mention backgrounds only; the textarea remains the sole
  // glyph renderer. Rendering the full text on both layers and hiding the
  // textarea with `color: transparent` was fragile: a compositing or scroll
  // mismatch could briefly expose both copies as doubled, overlapping text.
  const highlightedInput = createMemo(() => highlightMentions(input()));

  createEffect(() => {
    // Reset selected index when filtered list changes
    filteredCommands();
    filteredMentions();
    setSelectedIndex(0);
  });

  createEffect(() => {
    // Keep the highlighted command visible: the drop-up list is reversed and
    // scrollable, so the default (index 0) sits at the bottom and arrow
    // navigation can move the selection out of the current scroll window.
    selectedIndex();
    filteredCommands();
    filteredMentions();
    const list = commandListRef;
    if (!list) return;
    const el = list.querySelector('.autocomplete-item.selected') as HTMLElement | null;
    if (!el) return;
    const elRect = el.getBoundingClientRect();
    const listRect = list.getBoundingClientRect();
    if (elRect.top < listRect.top) {
      list.scrollTop -= listRect.top - elRect.top;
    } else if (elRect.bottom > listRect.bottom) {
      list.scrollTop += elRect.bottom - listRect.bottom;
    }
  });

  const syncCaret = () => {
    if (!textareaRef) return;
    const pos = textareaRef.selectionStart ?? textareaRef.value.length;
    setCaretPos(pos);
    if (skipNextMentionSync) {
      skipNextMentionSync = false;
      return;
    }
    updateActiveMention(textareaRef.value, pos);
  };

  const applyCommand = (cmd: CommandInfo) => {
    // Built-in commands run a local UI action and clear the input rather than
    // completing the text or being sent to the agent.
    if (isBuiltin(cmd) && !cmd.acceptsArguments) {
      updateInput('');
      setSelectedIndex(0);
      cmd.run();
      return;
    }
    // Replace the initial slash word with the completed command
    const text = input();
    const replaced = text.replace(/^\/\S*/, `/${cmd.name} `);
    updateInput(replaced);
    setSelectedIndex(0);
    requestAnimationFrame(() => {
      if (!textareaRef) return;
      textareaRef.value = replaced;
      textareaRef.focus();
      textareaRef.setSelectionRange(replaced.length, replaced.length);
      syncCaret();
    });
  };

  const applyMention = (file: FileMentionInfo, options: { trailingSpace: boolean; keepOpen: boolean }) => {
    const mention = activeMention();
    if (!mention || !textareaRef) return;
    const text = input();
    const inserted = `${formatMention(file.path)}${options.trailingSpace ? ' ' : ''}`;
    const replaced = text.slice(0, mention.start) + inserted + text.slice(mention.end);
    const nextPos = mention.start + inserted.length;
    textareaRef.value = replaced;
    updateInput(replaced);
    if (options.keepOpen) {
      // Tab behaves like autocomplete: fill the text but keep the current
      // dropdown/results/selection alive. The keyup after Tab would otherwise
      // re-detect the completed mention, re-query, and reset navigation.
      skipNextMentionSync = true;
      suppressNextMentionRequest();
      setActiveMention({ query: file.path, start: mention.start, end: nextPos });
    } else {
      setSelectedIndex(0);
      clearMentionResults();
      setActiveMention(null);
    }
    requestAnimationFrame(() => {
      textareaRef?.focus();
      textareaRef?.setSelectionRange(nextPos, nextPos);
      setCaretPos(nextPos);
    });
  };

  const handleSubmit = (e?: Event) => {
    e?.preventDefault();
    if (props.disabled) return;
    if (isListening() || isStartingVoice()) cancelVoiceInput();
    // Intercept built-in commands locally instead of sending them to the agent.
    const commandMatch = input().trim().match(/^\/(\S+)(?:\s+(.*))?$/);
    const builtin = commandMatch && builtinCommands.find(c => c.name === commandMatch[1]);
    if (builtin && (!commandMatch[2] || builtin.acceptsArguments)) {
      updateInput('');
      builtin.run(commandMatch[2]);
      return;
    }
    // Drafting is available offline, but neither Enter nor a stale click may
    // submit (or consume the draft's attachments) until the stream reconnects.
    if (!props.isConnected || isReadingAttachments() || (!input().trim() && attachments().length === 0 && props.reviewComments.length === 0)) return;
    const text = input();
    const pending = takeAttachments();
    updateInput('');
    setActiveMention(null);
    clearMentionResults();
    setSelectedIndex(0);
    props.onSubmit(text, pending, props.reviewComments);
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault();
      const levels = props.thinkingLevels;
      if (levels.length > 1) {
        const nextIndex = (selectedThinkingIndex() + 1) % levels.length;
        selectThinkingIndex(nextIndex);
      }
      return;
    }

    const mentions = filteredMentions();
    const commands = filteredCommands();

    if (mentions) {
      if (e.key === 'Escape') {
        e.preventDefault();
        setActiveMention(null);
        clearMentionResults();
        setSelectedIndex(0);
        return;
      }
      // Only intercept navigation/commit keys when there's something to pick.
      // With no results (still loading, or a mention like "@name" with no file
      // match) Enter must fall through to submit instead of being swallowed.
      if (mentions.length) {
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSelectedIndex((prev) => (prev + 1) % mentions.length);
          return;
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSelectedIndex((prev) => (prev - 1 + mentions.length) % mentions.length);
          return;
        } else if (e.key === 'Enter') {
          e.preventDefault();
          applyMention(mentions[selectedIndex()], { trailingSpace: true, keepOpen: false });
          return;
        } else if (e.key === 'Tab') {
          e.preventDefault();
          applyMention(mentions[selectedIndex()], { trailingSpace: false, keepOpen: true });
          return;
        }
      }
    }

    if (commands) {
      // In a drop-up, ArrowUp moves visually UP (away from input) -> higher index
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % commands.length);
        return;
      }
      // ArrowDown moves visually DOWN (towards input) -> lower index
      else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + commands.length) % commands.length);
        return;
      } else if (e.key === 'Enter') {
        e.preventDefault();
        applyCommand(commands[selectedIndex()]);
        return;
      } else if (e.key === 'Escape') {
        // Close the popup but keep what the user typed, mirroring the mention
        // popup's Escape (which just closes without clearing the field).
        e.preventDefault();
        setDismissedCommand(input());
        setSelectedIndex(0);
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const isEmpty = () => isReadingAttachments() || (!input().trim() && attachments().length === 0 && props.reviewComments.length === 0);

  return (
    <div ref={composerRoot} onFocusIn={focusComposer} onFocusOut={blurComposer} class={`input-area relative ${compact() ? 'is-compact' : ''} ${isDragOver() ? 'drag-over' : ''}`} onDrop={handleDrop} onDragOver={(e) => e.preventDefault()} onDragEnter={handleDragEnter} onDragLeave={handleDragLeave}>
      <AttachmentList attachments={attachments()} onRemove={removeAttachment} />
      <Show when={isReadingAttachments()}><div class="attachment-status" role="status">Reading attachments…</div></Show>
      <Show when={attachmentError()}><div class="attachment-status error" role="alert">{attachmentError()}</div></Show>
      <ReviewCommentList comments={props.reviewComments} onRemove={props.onRemoveReviewComment} />
      <AutocompletePopup
        mentions={filteredMentions()}
        commands={filteredCommands()}
        selectedIndex={selectedIndex()}
        mentionHeader={`Mentions ${!props.projectId ? '• No project selected' : isMentionLoading() ? '• Searching…' : ''}`}
        mentionEmpty={mentionEmptyText()}
        listRef={(element) => { commandListRef = element; }}
        onMention={(file) => applyMention(file, { trailingSpace: true, keepOpen: false })}
        onCommand={applyCommand}
      />
      <div class="input-field-shell">
        <div
          ref={highlightRef}
          class="input-highlight-layer"
          aria-hidden="true"
          innerHTML={highlightedInput()}
        />
        <textarea
          ref={textareaRef}
          class="input-field"
          onMouseDown={(event) => {
            const field = event.currentTarget;
            if (!compact() || field.disabled || field.value || event.button !== 0) return;
            // Safari can keep the caret at the compact field's old coordinates.
            // Expand before focus, but leave native tap placement alone for drafts.
            event.preventDefault();
            setEditing(true);
            field.focus();
          }}
          placeholder={mobile() ? (props.isProcessing ? 'Steer the agent…' : 'Message Sylph…') : props.isProcessing
            ? "Steer the agent — Enter queues this while it works"
            : "Ask anything, @ to mention, / for actions"}
          value={input()}
          onInput={(e) => {
            const text = e.currentTarget.value;
            const pos = e.currentTarget.selectionStart ?? text.length;
            updateInput(text);
            setCaretPos(pos);
            updateActiveMention(text, pos);
            if (highlightRef) highlightRef.scrollTop = e.currentTarget.scrollTop;
          }}
          onScroll={(e) => { if (highlightRef) highlightRef.scrollTop = e.currentTarget.scrollTop; }}
          onKeyDown={handleKeyDown}
          onKeyUp={syncCaret}
          onClick={syncCaret}
          onSelect={syncCaret}
          onPaste={handlePaste}
          rows={1}
          disabled={props.disabled}
        />
      </div>
      <Show when={voiceError()}>
        <div class="voice-input-status error" role="alert">{voiceError()}</div>
      </Show>
      <div class="input-toolbar">
        <div class="input-toolbar-left">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style="display: none;"
            onChange={handleFileInput}
          />
          <Show when={!mobile()} fallback={
            <MobileControls
              models={props.models} selectedModel={props.selectedModel} onSelectModel={props.onSelectModel}
              thinkingLevels={props.thinkingLevels} selectedThinkingLevel={props.selectedThinkingLevel}
              thinkingLabel={selectedThinkingLabel()} onSelectThinkingLevel={props.onSelectThinkingLevel}
              permissionMode={props.permissionMode} onSelectPermissionMode={props.onSelectPermissionMode}
              permissionLocked={props.isProcessing || props.disabled} disabled={props.disabled}
              onFile={() => fileInputRef?.click()} onAddFolder={props.onAddFolder}
              onMention={props.projectId ? () => {
                const text = input();
                const pos = textareaRef?.selectionStart ?? text.length;
                const prefix = text.slice(0, pos);
                const insert = prefix && !/\s$/.test(prefix) ? ' @' : '@';
                const next = prefix + insert + text.slice(textareaRef?.selectionEnd ?? pos);
                updateInput(next);
                textareaRef?.focus();
                textareaRef?.setSelectionRange(pos + insert.length, pos + insert.length);
                updateActiveMention(next, pos + insert.length);
              } : undefined}
              api={open => { openMobile = open; }}
            />
          }>
            <button class="input-toolbar-btn" title="Add images, PDFs, or files (10 MB each, 16 MB total)" aria-label="Add attachments" disabled={props.disabled} onClick={() => fileInputRef?.click()}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="12" y1="5" x2="12" y2="19"></line>
                <line x1="5" y1="12" x2="19" y2="12"></line>
              </svg>
            </button>
            <CustomSelect
              triggerClass="model-selector"
              value={props.selectedModel}
              onChange={(val) => {
                props.onSelectModel(val);
                // Return focus to the composer after picking a model (rAF so it
                // runs once the dropdown has closed and the DOM has reconciled).
                requestAnimationFrame(() => textareaRef?.focus());
              }}
              options={props.models}
              placeholder="Default model"
              position="top"
              searchable
              searchPlaceholder="Search models..."
              noOptionsText="No models found"
              groupBy={(opt) => opt.provider}
              api={(a) => { modelSelectApi = a; }}
            />
            <ThinkingSelector
              levels={props.thinkingLevels}
              selectedIndex={selectedThinkingIndex()}
              selectedLabel={selectedThinkingLabel()}
              open={isThinkingSliderOpen()}
              draggedIndex={draggedThinkingIndex()}
              containerRef={(element) => { thinkingSliderRef = element; }}
              inputRef={(element) => { thinkingSliderInputRef = element; }}
              onToggle={() => setIsThinkingSliderOpen((open) => !open)}
              onUpdate={updateThinkingSlider}
              onCommit={commitThinkingSlider}
              onClose={() => setIsThinkingSliderOpen(false)}
              onReturnFocus={() => requestAnimationFrame(() => textareaRef?.focus())}
            />
            <PermissionModeSelector
              value={props.permissionMode}
              onChange={(mode) => {
                props.onSelectPermissionMode(mode);
                requestAnimationFrame(() => textareaRef?.focus());
              }}
              disabled={props.isProcessing || props.disabled}
            />
          </Show>
        </div>

        <div class="input-toolbar-right">
          <Show when={!mobile()}><ContextIndicator context={props.contextInfo ?? null} sessionId={props.sessionId} /></Show>
        <Show when={props.isProcessing}>
          <Show when={!isEmpty()}>
            <button
              class="send-button"
              onClick={() => handleSubmit()}
              disabled={props.disabled || !props.isConnected}
              title={!props.isConnected ? "Disconnected — reconnect to send" : "Steer the agent — delivers this message mid-run"}
              aria-label="Steer the agent"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="5" y1="12" x2="19" y2="12"></line>
                <polyline points="12 5 19 12 12 19"></polyline>
              </svg>
            </button>
          </Show>
          <button
            class="stop-button"
            onClick={() => props.onStop()}
            title="Stop generation"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
            </svg>
          </button>
        </Show>
        <Show when={!props.isProcessing}>
          <Show when={isEmpty() || isListening() || isStartingVoice()} fallback={
            <button
              class="send-button"
              onClick={() => handleSubmit()}
              disabled={props.disabled || !props.isConnected}
              title={!props.isConnected ? "Disconnected — reconnect to send" : props.disabled ? "Respond to the request first" : "Send message"}
              aria-label="Send message"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="5" y1="12" x2="19" y2="12"></line>
                <polyline points="12 5 19 12 12 19"></polyline>
              </svg>
            </button>
          }>
            <button
              class={`send-button microphone-button ${isListening() || isStartingVoice() ? 'listening' : ''}`}
              type="button"
              onClick={toggleVoiceInput}
              disabled={props.disabled || !voiceInputSupported()}
              title={!voiceInputSupported()
                ? "Voice input is not supported in this browser"
                : isListening() || isStartingVoice()
                  ? "Stop voice input"
                  : "Start voice input"}
              aria-label={isListening() || isStartingVoice() ? "Stop voice input" : "Start voice input"}
              aria-pressed={isListening() || isStartingVoice()}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"></path>
                <path d="M19 10v2a7 7 0 0 1-14 0v-2"></path>
                <line x1="12" y1="19" x2="12" y2="22"></line>
              </svg>
              <Show when={isListening() || isStartingVoice()}>
                <span class="microphone-pulse" aria-hidden="true" />
              </Show>
            </button>
          </Show>
        </Show>
        </div>
      </div>
    </div>
  );
}
