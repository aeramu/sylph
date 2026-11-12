import { createEffect, createMemo, createSignal, onCleanup, type Accessor } from 'solid-js';
import type { ChatMessage, ToolCall } from '../../types';
import { computeSessionDiffs, emptyDiffSummary, type SessionDiffs } from '../../lib/sessionDiff';
import { getEdits } from '../../lib/toolFormat';
import { afterPaint } from '../../lib/afterPaint';

const empty = (): SessionDiffs => ({ turnOf: [], session: emptyDiffSummary(), turns: new Map() });

/** Only subscribe to inputs that can change file diffs, not streamed prose. */
function diffInputs(messages: readonly ChatMessage[]): ChatMessage[] {
  return messages.map(message => ({
    id: message.id, role: message.role, content: '',
    tools: message.role === 'assistant' ? message.tools?.flatMap((tool): ToolCall[] => {
      if (!['read', 'write', 'edit'].includes(tool.name) || tool.status !== 'success') return [];
      const args = tool.args;
      return [{ name: tool.name, status: tool.status,
        output: tool.name === 'read' ? tool.output : undefined,
        args: { path: args?.path, offset: args?.offset, limit: args?.limit,
          ...(tool.name === 'write' ? { content: args?.content } : {}),
          ...(tool.name === 'edit' ? { edits: getEdits(args) } : {}),
        },
      }];
    }) : undefined,
  }));
}

export function createDeferredSessionDiffs(options: {
  messages: readonly ChatMessage[];
  sessionKey: Accessor<string>;
  ready: Accessor<boolean>;
  prefix?: Accessor<readonly ChatMessage[]>;
}) {
  const inputs = createMemo(() => diffInputs([...(options.prefix?.() ?? []), ...options.messages]));
  const [result, setResult] = createSignal<{ key: string; value: SessionDiffs }>();
  const [pending, setPending] = createSignal(true);
  const blank = empty();
  createEffect(() => {
    const key = options.sessionKey();
    const ready = options.ready();
    const messages = inputs();
    const prefixLength = options.prefix?.().length ?? 0;
    setPending(true);
    if (!ready) return;
    const cancel = afterPaint(() => {
      const value = computeSessionDiffs(messages);
      // Summaries use the complete input; timeline indices use only visible history.
      value.turnOf = value.turnOf.slice(prefixLength);
      setResult({ key, value });
      setPending(false);
    });
    onCleanup(cancel);
  });
  return {
    diffs: () => result()?.key === options.sessionKey() ? result()!.value : blank,
    pending,
  };
}
