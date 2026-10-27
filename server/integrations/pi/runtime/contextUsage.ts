import { getContextBreakdown } from './contextBreakdown.ts';

// Snapshot context-window usage for the composer's context indicator. The
// section breakdown uses chars/4 estimates; aggregate usage is SDK-reported.
export function getContextInfo(session: any, options: { details?: boolean } = {}) {
  try {
    const usage = session.getContextUsage?.();
    if (!usage) return undefined;
    const estimate = (text: string) => Math.ceil((text?.length || 0) / 4);
    let systemPromptTokens = 0;
    try { systemPromptTokens = estimate(session.systemPrompt); } catch { /* unavailable before initialization */ }
    let toolTokens = 0;
    try {
      const activeNames = session.getActiveToolNames?.();
      const active = activeNames ? new Set(activeNames) : undefined;
      const tools = session.state?.tools ?? (session.getAllTools?.() || []).filter((tool: { name: string }) => !active || active.has(tool.name));
      for (const tool of tools) {
        toolTokens += estimate(`${tool.name} ${tool.description || ""} ${JSON.stringify(tool.parameters || {})}`);
      }
    } catch { /* unavailable tool registry */ }
    let breakdown: ReturnType<typeof getContextBreakdown> | undefined;
    try {
      if (options.details) breakdown = getContextBreakdown(session);
      systemPromptTokens = breakdown?.sections.find((section) => section.id === 'instructions')?.tokens ?? systemPromptTokens;
      toolTokens = breakdown?.sections.find((section) => section.id === 'definitions')?.tokens ?? toolTokens;
    } catch { /* preserve aggregate usage if detailed context is unavailable */ }
    const stats = options.details ? session.getSessionStats?.() : undefined;
    return {
      tokens: usage.tokens,
      contextWindow: usage.contextWindow,
      percent: usage.percent,
      systemPromptTokens,
      toolTokens,
      breakdown,
      stats: stats ? {
        userMessages: stats.userMessages,
        assistantMessages: stats.assistantMessages,
        toolCalls: stats.toolCalls,
        totalMessages: stats.totalMessages,
        tokens: stats.tokens,
        cost: stats.cost,
      } : undefined,
    };
  } catch {
    return undefined;
  }
}
