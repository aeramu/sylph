import { createEffect, createMemo, createSignal, For, Show, onCleanup } from 'solid-js';
import { PERMISSION_MODE_OPTIONS } from '../../../lib/permissionModes';
import type { ModelOption, PermissionMode, ThinkingLevel, ThinkingLevelOption } from '../../../types';
import { PermissionIcon } from './PermissionModeSelector';
import { ThinkingRange } from './ThinkingSelector';
import './MobileControls.css';

type Panel = 'settings' | 'models' | 'permissions' | 'add';
function AddIcon(props: { kind: 'attach' | 'folder' | 'mention' }) {
  const paths = {
    attach: 'M20 11.5 11 20.5a6 6 0 0 1-8.5-8.5L12 2.5a4 4 0 0 1 5.7 5.7l-9.4 9.4a2 2 0 0 1-2.8-2.8L14 6.3',
    folder: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1ZM12 10v6m-3-3h6',
    mention: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm0-4v6a2.5 2.5 0 0 0 5 0v-2a9 9 0 1 0-4.5 7.8',
  };
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={paths[props.kind]}/></svg>;
}

export default function MobileControls(props: {
  models: ModelOption[];
  selectedModel: string;
  onSelectModel: (id: string) => void;
  thinkingLevels: ThinkingLevelOption[];
  thinkingLabel: string;
  selectedThinkingLevel: ThinkingLevel;
  onSelectThinkingLevel: (level: ThinkingLevel) => void;
  permissionMode: PermissionMode;
  onSelectPermissionMode: (mode: PermissionMode) => void;
  permissionLocked: boolean;
  disabled: boolean;
  onFile: () => void;
  onMention?: () => void;
  onAddFolder?: () => void;
  api: (open: (panel: Panel) => void) => void;
}) {
  let popover!: HTMLElement;
  let add!: HTMLButtonElement;
  let settings!: HTMLButtonElement;
  const [panel, setPanel] = createSignal<Panel>();
  const [query, setQuery] = createSignal('');
  const model = createMemo(() => props.models.find(option => option.value === props.selectedModel));
  const name = () => {
    const option = model();
    const label = option?.label || props.selectedModel.split('/').at(-1) || 'Default model';
    const prefix = `${option?.provider}/`;
    return option?.provider && label.startsWith(prefix) ? label.slice(prefix.length) : label;
  };
  const index = () => Math.max(0, props.thinkingLevels.findIndex(level => level.value === props.selectedThinkingLevel));
  const [dragged, setDragged] = createSignal<number | null>(null);
  const previewLabel = () => props.thinkingLevels[Math.round(dragged() ?? index())]?.label ?? props.thinkingLabel;
  const chooseLevel = (position: number) => {
    const level = props.thinkingLevels[Math.round(position)];
    setDragged(null);
    if (level && level.value !== props.selectedThinkingLevel) props.onSelectThinkingLevel(level.value);
  };
  const mode = () => PERMISSION_MODE_OPTIONS.find(option => option.value === props.permissionMode)?.label;
  const matches = createMemo(() => {
    const needle = query().trim().toLowerCase();
    return props.models.filter(m => `${m.provider ?? ''} ${m.label} ${m.value} ${m.searchText ?? ''}`.toLowerCase().includes(needle));
  });
  const trigger = () => panel() === 'add' ? add : settings;
  const close = (restoreFocus = false) => {
    const button = trigger();
    setPanel(undefined);
    setDragged(null);
    if (restoreFocus) button.focus({ preventScroll: true });
  };
  const open = (next: Panel) => {
    setQuery('');
    setDragged(null);
    setPanel(next);
  };
  const toggle = (next: 'settings' | 'add') => {
    if (panel() && trigger() === (next === 'add' ? add : settings)) close();
    else open(next);
  };
  const run = (action: () => void) => { close(); action(); };
  props.api(open);

  createEffect(() => {
    const current = panel();
    if (!current) return;
    const button = trigger();
    const composer = button.closest('.input-area') ?? button;
    const viewport = window.visualViewport;
    // Anchor to the composer in CSS. A keyboard resize can move the app
    // *after* visualViewport fires, without resizing the composer itself.
    const position = () => {
      const rect = composer.getBoundingClientRect();
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const above = rect.top - top - 16;
      const below = bottom - rect.bottom - 16;
      const up = above >= 200 || above >= below;
      popover.classList.toggle('opens-below', !up);
      popover.style.setProperty('--available', `${Math.max(0, up ? above : below)}px`);
    };
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    };
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!popover.contains(target) && !settings.contains(target) && !add.contains(target)) close();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close(true); }
    };
    popover.scrollTop = 0;
    position();
    popover.focus({ preventScroll: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(composer);
    observer.observe(composer.closest('.chat-container') ?? document.documentElement);
    window.addEventListener('resize', schedule);
    viewport?.addEventListener('resize', schedule);
    viewport?.addEventListener('scroll', schedule);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', key);
    onCleanup(() => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      viewport?.removeEventListener('resize', schedule);
      viewport?.removeEventListener('scroll', schedule);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', key);
    });
  });
  return <>
    <button ref={add} aria-expanded={panel() === 'add'} type="button" class="input-toolbar-btn" aria-label="Add attachments" aria-haspopup="dialog" disabled={props.disabled} onClick={() => toggle('add')}>
      <svg width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14M12 5v14"/></svg>
    </button>
    <button ref={settings} aria-expanded={!!panel() && panel() !== 'add'} type="button" class="mobile-agent-trigger" aria-haspopup="dialog"
      aria-label={`Agent settings: ${name()}, thinking ${props.thinkingLabel}, ${mode()}`} onClick={() => toggle('settings')}>
      <span class="mobile-model-name">{name()}</span>
      <span class="mobile-effort">{props.thinkingLabel}</span>
      <Show when={props.permissionMode === 'relaxed'}><span class="permission-mode-trigger-icon"><PermissionIcon mode="relaxed"/></span></Show>
      <svg width="14" height="14" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.6" fill="none" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
    </button>
    <Show when={!!panel()}>
      <section ref={popover} class="mobile-agent-popover" role="dialog" tabIndex={-1} data-panel={panel()}
        aria-label={panel() === 'models' ? 'Choose model' : panel() === 'permissions' ? 'Permissions' : panel() === 'add' ? 'Add to chat' : 'Agent settings'}>
        <Show when={panel() === 'add'}>
          <button class="agent-pop-row" disabled={props.disabled} onClick={() => run(props.onFile)}><AddIcon kind="attach"/>Attach photo or file</button>
          <Show when={props.onAddFolder}>{action => <button class="agent-pop-row" onClick={() => run(action())}><AddIcon kind="folder"/>Add workspace folder</button>}</Show>
          <Show when={props.onMention}>{action => <button class="agent-pop-row" onClick={() => run(action())}><AddIcon kind="mention"/>Mention file</button>}</Show>
        </Show>
        <Show when={panel() === 'settings'}>
          <button class="agent-pop-setting" onClick={() => open('models')}>
            Model <span class="agent-pop-value">{name()}</span><span aria-hidden="true">›</span>
          </button>
          <Show when={props.thinkingLevels.length}>
            <div class="agent-pop-thinking">
              <div class="agent-pop-thinking-label">Thinking <span class="agent-pop-value">{previewLabel()}</span></div>
              <div class="agent-pop-thinking-track">
                <span>Faster</span>
                <ThinkingRange levels={props.thinkingLevels} selectedIndex={index()} selectedLabel={previewLabel()}
                  draggedIndex={dragged()} onUpdate={setDragged} onCommit={chooseLevel} onCancel={() => setDragged(null)}/>
                <span>Smarter</span>
              </div>
            </div>
          </Show>
          <button class="agent-pop-setting" disabled={props.permissionLocked} onClick={() => open('permissions')}>
            Permissions <span class="agent-pop-value">{mode()}</span><span aria-hidden="true">›</span>
          </button>
        </Show>
        <Show when={panel() === 'permissions'}>
          <For each={PERMISSION_MODE_OPTIONS}>{option =>
            <button class="agent-pop-row" disabled={props.permissionLocked} aria-pressed={option.value === props.permissionMode} onClick={() => { props.onSelectPermissionMode(option.value); open('settings'); }}>
              <span class="permission-mode-trigger-icon"><PermissionIcon mode={option.value}/></span>
              <span>{option.label}<small>{option.description}</small></span>
            </button>
          }</For>
        </Show>
        <Show when={panel() === 'models'}>
          <input type="search" placeholder="Search models…" aria-label="Search models" value={query()} onInput={e => setQuery(e.currentTarget.value)}/>
          <div class="agent-pop-models"><For each={matches()} fallback={<p>No models found</p>}>{option =>
            <button class="agent-pop-row" aria-pressed={option.value === props.selectedModel} onClick={() => { props.onSelectModel(option.value); close(true); }}>
              <span class="agent-model-name">{option.label}</span><small>{option.provider}</small>
            </button>
          }</For></div>
        </Show>
      </section>
    </Show>
  </>;
}
