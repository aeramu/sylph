import type { DiffMessage } from './sessionDiff.ts';
import { getEdits } from './toolEdits.ts';
type RawMessage = Record<string, any>;

/** Replay the same assistant/tool-result association as the chat mapper, without
 * prose, images, shell output, or background-job presentation state. */
export function changesInputs(messages: readonly RawMessage[]): DiffMessage[] {
  const result: DiffMessage[] = [];
  let assistant: DiffMessage | undefined;
  for (const message of messages) {
    if (message.role === 'user') {
      result.push({ role: 'user' });
      assistant = undefined;
    } else if (message.role === 'assistant') {
      assistant = { role: 'assistant', tools: [] };
      for (const part of Array.isArray(message.content) ? message.content : []) {
        if (part.type !== 'toolCall' || !['read', 'write', 'edit'].includes(part.name)) continue;
        const args = part.arguments;
        assistant.tools!.push({
          id: part.id, name: part.name, status: 'running',
          args: { path: args?.path, offset: args?.offset, limit: args?.limit,
            ...(part.name === 'write' ? { content: args?.content } : {}),
            ...(part.name === 'edit' ? { edits: getEdits(args) } : {}),
          },
        });
      }
      result.push(assistant);
    } else if (message.role === 'custom') {
      assistant = undefined;
    } else if (message.role === 'toolResult') {
      const tool = assistant?.tools?.find(tool => tool.id === message.toolCallId);
      if (!tool) continue;
      tool.status = message.isError ? 'error' : 'success';
      if (tool.name === 'read') tool.output = typeof message.content === 'string' ? message.content
        : Array.isArray(message.content) ? message.content.filter((part: any) => part.type === 'text').map((part: any) => part.text || '').join('') : '';
    }
  }
  // Non-file assistant messages don't affect replay; omit them from revision
  // hashing so streamed prose doesn't invalidate cached file changes.
  return result.filter(message => message.role === 'user' || message.tools?.length);
}
