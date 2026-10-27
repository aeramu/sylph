import { createMemo, createSignal, For, Show } from 'solid-js';
import type { WorkItem } from '../../lib/toolGroups';
import ThinkingSection from './ThinkingSection';
import DisclosureChevron from '../../shared/ui/DisclosureChevron';
import BackgroundJobCard from './components/BackgroundJobCard';
import ToolExecution from './ToolExecution';
import './ToolGroup.css';

export default function ToolGroup(props: { items: WorkItem[]; sessionId?: string }) {
  // Grouping creates fresh wrappers on each timeline update. Preserve child
  // identity while resolving the latest data, including immutable replacements.
  const itemsById = createMemo(() => new Map(props.items.map(item => [item.id, item])));
  const itemIds = createMemo(() => [...itemsById().keys()]);
  const tools = () => props.items.flatMap(item => item.kind === 'tool' ? [item.tool] : []);
  const thoughts = () => props.items.filter(item => item.kind === 'thought').length;
  const running = () => props.items.some(item => item.kind === 'thought'
    ? item.message.isThinking : item.tool.status === 'running');
  const failures = () => tools().filter(tool => tool.status === 'error').length;
  const summary = () => [
    tools().length ? `${tools().length} ${tools().length === 1 ? 'tool call' : 'tool calls'}` : '',
    thoughts() ? `${thoughts()} ${thoughts() === 1 ? 'thought' : 'thoughts'}` : '',
  ].filter(Boolean).join(' · ');
  const loneThought = () => props.items.length === 1 && props.items[0].kind === 'thought'
    ? props.items[0].message : undefined;
  // Groups start collapsed; once opened, only the reader should close them.
  // A brief gap between tool calls is not a reason to discard that choice.
  const [expanded, setExpanded] = createSignal(false);

  return <Show when={loneThought()} fallback={<div class="tool-group">
    <button class="tool-group-header" aria-expanded={expanded()} onClick={() => setExpanded(!expanded())}>
      <span classList={{ 'tool-group-active': running() }}>{running() ? 'Working' : 'Worked'}</span>
      <span class="tool-group-count">{summary()}</span>
      <Show when={failures()}><span class="tool-group-errors">{failures()} failed</span></Show>
      <DisclosureChevron expanded={expanded()} />
    </button>
    <Show when={expanded()}>
      <div class="tool-group-details">
        <For each={itemIds()}>{id => {
          const thought = () => { const item = itemsById().get(id); return item?.kind === 'thought' ? item.message : undefined; };
          const tool = () => { const item = itemsById().get(id); return item?.kind === 'tool' ? item.tool : undefined; };
          return <>
            <Show when={thought()}>{message => <ThinkingSection text={message().thinking || ''} active={!!message().isThinking} />}</Show>
            <Show when={tool()}>{value =>
              <Show when={value().name === 'bg_run' && value().backgroundJob} fallback={<ToolExecution tool={value()} />}>
                {job => <BackgroundJobCard jobs={[job()]} sessionId={props.sessionId} embedded />}
              </Show>
            }</Show>
          </>;
        }}</For>
      </div>
    </Show>
  </div>}>
    {thought => <ThinkingSection text={thought().thinking || ''} active={!!thought().isThinking} />}
  </Show>;
}
