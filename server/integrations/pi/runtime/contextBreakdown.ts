import { convertToLlm, estimateTokens, type AgentSession } from '@earendil-works/pi-coding-agent';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { ContextUsageBreakdown, ContextUsageItem, ContextUsageSection } from '../../../../shared/contextUsage.ts';
import { bashCommandGroup } from './bashCommandGroup.ts';

const estimate = (text: string) => Math.ceil(text.length / 4);
const descending = (a: ContextUsageItem, b: ContextUsageItem) => b.tokens - a.tokens;

function instructionItems(prompt: string): ContextUsageItem[] {
  const items: ContextUsageItem[] = [];
  const add = (label: string, text: string) => {
    if (text.trim()) items.push({ label, tokens: estimate(text) });
  };
  // Inspect only sections actually present in the effective prompt, not every
  // discovered resource (which may have been removed by extensions).
  const rest = prompt.replace(/^<([a-z][a-z0-9_-]*)>\n([\s\S]*?)^<\/\1>/gm, (whole, name: string, content: string) => {
    if (name === 'project_context') {
      const remainder = content.replace(/<project_instructions path="([^"]+)">\n([\s\S]*?)\n<\/project_instructions>/g,
        (block, path: string, body: string) => {
          const filename = path.replace(/\\/g, '/');
          const other = body.replace(/^# Persona[^\n]*\n[\s\S]*?(?=^# |$(?![\s\S]))/gm, (persona) => {
            add(`Persona · ${filename}`, persona);
            return '';
          });
          add(`Project instructions · ${filename}`, other);
          add('Project context framing', block.replace(body, ''));
          return '';
        });
      add('Project context framing', whole.replace(content, remainder));
    } else if (name === 'skills') {
      const remainder = content.replace(/<skill>\s*<name>([^<]+)<\/name>[\s\S]*?<\/skill>/g,
        (skill, skillName: string) => { add(`Skill · ${skillName}`, skill); return ''; });
      add('Skill instructions / framing', whole.replace(content, remainder));
    } else {
      const labels: Record<string, string> = {
        addendum: 'Additional instructions', tools: 'Tool guidelines', rules: 'Rules', docs: 'Documentation guidance', cwd: 'Working directory',
      };
      add(labels[name] ?? name.replace(/_/g, ' '), whole);
    }
    return '';
  });
  add('Base prompt / other instructions', rest);
  // Merge repeated framing labels.
  const merged = new Map<string, ContextUsageItem>();
  for (const item of items) {
    const previous = merged.get(item.label);
    if (previous) previous.tokens += item.tokens;
    else merged.set(item.label, item);
  }
  return [...merged.values()].sort(descending);
}

export function getContextBreakdown(session: Partial<Pick<AgentSession, 'systemPrompt' | 'state' | 'sessionManager' | 'getAllTools' | 'getActiveToolNames'>>): ContextUsageBreakdown {
  const sections: ContextUsageSection[] = [];
  const prompt = session.systemPrompt ?? '';
  const instructions = instructionItems(prompt);
  sections.push({ id: 'instructions', label: 'Instructions', tokens: estimate(prompt), items: instructions });

  // Prefer the actual prepared loadout; configured/deferred tools aren't all
  // declared to the model, and prepared descriptions can differ from the registry.
  const activeNames = session.getActiveToolNames?.();
  const active = activeNames ? new Set(activeNames) : undefined;
  const tools = session.state?.tools ?? (session.getAllTools?.() ?? []).filter((tool) => !active || active.has(tool.name));
  const definitions = tools.map((tool) => ({ label: tool.name, tokens: estimate(`${tool.name} ${tool.description ?? ''} ${JSON.stringify(tool.parameters ?? {})}`) })).sort(descending);
  sections.push({ id: 'definitions', label: 'Tool definitions', tokens: definitions.reduce((sum, item) => sum + item.tokens, 0), count: definitions.length, items: definitions });

  const categories = [
    { id: 'user', label: 'Your messages' },
    { id: 'assistant', label: 'Assistant messages' },
    { id: 'calls', label: 'Tool calls' },
    { id: 'results', label: 'Tool results' },
    { id: 'summaries', label: 'Retained summaries' },
    { id: 'other', label: 'Other context' },
  ].map((category): ContextUsageSection => ({ ...category, tokens: 0, count: 0, items: [] }));
  const byId = new Map(categories.map((category) => [category.id, category]));
  const contributors: ContextUsageItem[] = [];
  const bashCalls = new Map<string, unknown>();
  const isBash = (name: string) => name === 'bash' || name.endsWith('.bash');
  const addBashGroup = (item: ContextUsageItem, command: unknown, tokens: number) => {
    const items = item.items ??= [];
    const label = bashCommandGroup(command);
    const existing = items.find((item) => item.label === label);
    if (existing) { existing.tokens += tokens; existing.count!++; }
    else items.push({ label, tokens, count: 1 });
    return label;
  };
  const messages: AgentMessage[] = session.sessionManager?.buildSessionContext().messages ?? session.state?.messages ?? [];
  const add = (id: string, label: string, tokens: number) => {
    const category = byId.get(id)!;
    category.tokens += tokens;
    const existing = category.items!.find((item) => item.label === label);
    if (existing) { existing.tokens += tokens; existing.count = (existing.count ?? 0) + 1; return existing; }
    const item = { label, tokens, count: 1 };
    category.items!.push(item);
    return item;
  };
  for (const [index, message] of messages.entries()) {
    if (message.role === 'system') continue; // effective prompt counted above
    const converted = convertToLlm([message]);
    if (!converted.length) continue; // e.g. !! bash executions excluded from context
    const tokens = converted.reduce((sum, msg) => sum + estimateTokens(msg), 0);
    let id = 'other';
    let label = 'Extension messages';
    let bashCommand: { command: unknown } | undefined;
    if (message.role === 'user') { id = 'user'; label = 'User message'; }
    else if (message.role === 'assistant') {
      let assistantTokens = 0;
      let hasAssistantContent = false;
      for (const [blockIndex, block] of message.content.entries()) {
        const part = estimateTokens({ ...message, content: [block] });
        if (block.type === 'toolCall') {
          const calls = byId.get('calls')!;
          calls.count!++;
          const item = add('calls', block.name, part);
          let callLabel = block.name;
          if (isBash(block.name)) {
            bashCalls.set(block.id, block.arguments?.command);
            callLabel += ` → ${addBashGroup(item, block.arguments?.command, part)}`;
          }
          contributors.push({ label: `Tool call · ${callLabel} · context #${index + 1} · block #${blockIndex + 1}`, tokens: part });
        } else {
          hasAssistantContent = true;
          assistantTokens += part;
          add('assistant', block.type === 'text' ? 'Replies' : 'Reasoning', part);
        }
      }
      if (hasAssistantContent) byId.get('assistant')!.count!++;
      contributors.push({ label: `Assistant message · context #${index + 1}`, tokens: assistantTokens });
      continue; // calls and assistant text were accounted for separately
    } else if (message.role === 'toolResult') {
      id = 'results'; label = message.toolName;
      if (isBash(message.toolName)) bashCommand = { command: bashCalls.get(message.toolCallId) };
    }
    else if (message.role === 'compactionSummary' || message.role === 'branchSummary') {
      id = 'summaries'; label = message.role === 'compactionSummary' ? 'Compaction summary' : 'Branch summary';
    } else if (message.role === 'bashExecution') {
      id = 'results'; label = 'Shell executions';
      bashCommand = { command: message.command };
    }
    const category = byId.get(id)!;
    category.count!++;
    const item = add(id, label, tokens);
    const contributorLabel = bashCommand ? `${label} → ${addBashGroup(item, bashCommand.command, tokens)}` : label;
    contributors.push({ label: `${contributorLabel} · context #${index + 1}`, tokens });
  }
  for (const category of categories) {
    category.items!.sort(descending);
    for (const item of category.items!) item.items?.sort(descending);
  }
  sections.push(...categories);
  return { sections, largestContributors: contributors.filter((item) => item.tokens > 0).sort(descending).slice(0, 5) };
}
