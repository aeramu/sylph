import { describe, expect, it, vi } from 'vitest';
import { SessionManager, estimateTokens } from '@earendil-works/pi-coding-agent';
import { getContextBreakdown } from './contextBreakdown.ts';
import { getContextInfo } from './contextUsage.ts';

const user = (content: string) => ({ role: 'user' as const, content, timestamp: 0 });
const tool = (name: string, description = 'description') => ({ name, description, parameters: { type: 'object' }, execute: vi.fn() });
const section = (breakdown: ReturnType<typeof getContextBreakdown>, id: string) => breakdown.sections.find((entry) => entry.id === id)!;

describe('context breakdown', () => {
  it('attributes only instructions and skills present in the effective prompt', () => {
    const prompt = `Base prompt\n\n<project_context>\nProject-specific instructions and guidelines:\n\n<project_instructions path="/work/AGENTS.md">\n# Persona: Personal Assistant\n- Name: Pi\n\n# Project\nUse tests.\n</project_instructions>\n</project_context>\n\n<skills>\nSkills help with tasks.\n<available_skills>\n<skill>\n<name>browser</name>\n<description>Open pages</description>\n<location>/skills/browser.md</location>\n</skill>\n</available_skills>\n</skills>\n\n<addendum>\nSandbox guidance\n</addendum>`;
    const breakdown = getContextBreakdown({ systemPrompt: prompt });
    const instructions = section(breakdown, 'instructions');
    expect(instructions.tokens).toBe(Math.ceil(prompt.length / 4));
    expect(instructions.items?.map((item) => item.label)).toEqual(expect.arrayContaining([
      'Base prompt / other instructions', 'Persona · /work/AGENTS.md', 'Project instructions · /work/AGENTS.md',
      'Skill · browser', 'Additional instructions',
    ]));
    expect(instructions.items!.find((item) => item.label === 'Persona · /work/AGENTS.md')!.tokens).toBe(Math.ceil('# Persona: Personal Assistant\n- Name: Pi\n\n'.length / 4));
    expect(instructions.items!.find((item) => item.label === 'Project instructions · /work/AGENTS.md')!.tokens).toBe(Math.ceil('# Project\nUse tests.'.length / 4));
  });

  it('counts only declared tools and uses prepared definitions instead of registry descriptions', () => {
    const session: any = {
      getAllTools: () => [tool('read'), tool('hidden'), tool('deferred')],
      getActiveToolNames: () => ['read'],
      state: { tools: [tool('read', 'prepared description')], messages: [] },
    };
    const definitions = section(getContextBreakdown(session), 'definitions');
    expect(definitions.count).toBe(1);
    expect(definitions.items).toEqual([{ label: 'read', tokens: Math.ceil('read prepared description {"type":"object"}'.length / 4) }]);
    delete session.state;
    expect(section(getContextBreakdown(session), 'definitions').items!.map((item) => item.label)).toEqual(['read']);
    session.getActiveToolNames = () => [];
    expect(section(getContextBreakdown(session), 'definitions').tokens).toBe(0);
  });

  it('uses the canonical compacted projection and honors context edits', () => {
    const manager = SessionManager.inMemory('/work');
    manager.appendMessage(user('old history'.repeat(1000)));
    const kept = manager.appendMessage(user('keep me'));
    manager.appendCompaction('short summary', kept, 10000);
    manager.appendContextEdit(kept, { content: 'edited' });
    const breakdown = getContextBreakdown({ sessionManager: manager });
    expect(section(breakdown, 'user')).toMatchObject({ tokens: 2, count: 1 });
    expect(section(breakdown, 'summaries').items![0].label).toBe('Compaction summary');
    expect(breakdown.largestContributors).toHaveLength(2);
    expect(breakdown.largestContributors.every((item) => item.tokens < 1000)).toBe(true);
  });

  it('separates replies, reasoning, arguments, tool results, summaries and extension messages', () => {
    const assistant: any = { role: 'assistant', content: [
      { type: 'text', text: 'reply' }, { type: 'thinking', thinking: 'thoughts' },
      { type: 'toolCall', id: 'call', name: 'read', arguments: { path: 'file' } },
    ], timestamp: 0 };
    const messages: any[] = [
      user('question'), assistant,
      { role: 'toolResult', toolName: 'read', content: [{ type: 'text', text: 'file text' }], timestamp: 0 },
      { role: 'toolResult', toolName: 'read', content: [{ type: 'text', text: 'more text' }], timestamp: 0 },
      { role: 'branchSummary', summary: 'branch', timestamp: 0 },
      { role: 'custom', customType: 'notice', content: 'context notice', timestamp: 0 },
      { role: 'bashExecution', command: 'echo x', output: 'x', excludeFromContext: true, timestamp: 0 },
    ];
    const breakdown = getContextBreakdown({ state: { tools: [], messages } } as any);
    const partTokens = assistant.content.map((block: any) => estimateTokens({ ...assistant, content: [block] }));
    expect(section(breakdown, 'assistant')).toMatchObject({ tokens: partTokens[0] + partTokens[1], count: 1 });
    expect(section(breakdown, 'assistant').items!.map((item) => item.label)).toEqual(['Replies', 'Reasoning']);
    expect(section(breakdown, 'calls')).toMatchObject({ tokens: partTokens[2], count: 1, items: [{ label: 'read', tokens: partTokens[2], count: 1 }] });
    expect(section(breakdown, 'assistant').tokens + section(breakdown, 'calls').tokens).toBe(partTokens.reduce((sum: number, tokens: number) => sum + tokens, 0));
    expect(section(breakdown, 'results')).toMatchObject({ count: 2, tokens: 6, items: [{ label: 'read', count: 2, tokens: 6 }] });
    expect(section(breakdown, 'summaries').count).toBe(1);
    expect(section(breakdown, 'other').count).toBe(1);
    expect(breakdown.largestContributors).toHaveLength(5);
    expect(breakdown.largestContributors.map((item) => item.tokens)).toEqual([...breakdown.largestContributors.map((item) => item.tokens)].sort((a, b) => b - a));
  });

  it('breaks bash results down by matched call command, without double-counting or returning arguments', () => {
    const calls: any = { role: 'assistant', timestamp: 0, content: [
      { type: 'toolCall', id: 'npm1', name: 'bash', arguments: { command: 'cd /private && npm test --token=secret' } },
      { type: 'toolCall', id: 'rg', name: 'bash', arguments: { command: 'rg secret src | head' } },
      { type: 'toolCall', id: 'npm2', name: 'bash', arguments: { command: 'npm run build' } },
      { type: 'toolCall', id: 'read', name: 'read', arguments: { command: 'grep secret' } },
    ] };
    const result = (id: string, length: number, toolName = 'bash') => ({ role: 'toolResult', toolCallId: id, toolName,
      content: [{ type: 'text', text: 'x'.repeat(length) }], timestamp: 0 });
    const messages: any[] = [calls, result('rg', 80), result('npm2', 120), result('npm1', 400),
      result('missing-call', 40), result('read', 20, 'read')];
    const breakdown = getContextBreakdown({ state: { tools: [], messages } } as any);
    const results = section(breakdown, 'results');
    expect(results).toMatchObject({ count: 5, tokens: 165 });
    expect(results.items).toEqual([
      { label: 'bash', count: 4, tokens: 160, items: [
        { label: 'npm', count: 2, tokens: 130 },
        { label: 'rg', count: 1, tokens: 20 },
        { label: 'Unknown command', count: 1, tokens: 10 },
      ] },
      { label: 'read', count: 1, tokens: 5 },
    ]);
    expect(results.items![0].items!.reduce((sum, item) => sum + item.tokens, 0)).toBe(160);
    expect(breakdown.largestContributors.some((item) => item.label.startsWith('bash → npm'))).toBe(true);
    expect(JSON.stringify(breakdown)).not.toMatch(/secret|private|--token/);
  });

  it('groups tool calls independently from results, including pending and namespaced bash calls', () => {
    const content = [
      { type: 'toolCall', id: 'npm1', name: 'functions.bash', arguments: { command: 'cd /private && npm test --token=secret' } },
      { type: 'toolCall', id: 'npm2', name: 'functions.bash', arguments: { command: 'npm run build' } },
      { type: 'toolCall', id: 'rg', name: 'functions.bash', arguments: { command: 'rg secret src' } },
      { type: 'toolCall', id: 'unknown', name: 'functions.bash', arguments: {} },
      { type: 'toolCall', id: 'read', name: 'read', arguments: { path: '/private/file' } },
    ];
    const assistant: any = { role: 'assistant', content, timestamp: 0 };
    const breakdown = getContextBreakdown({ state: { tools: [], messages: [assistant] } } as any);
    const calls = section(breakdown, 'calls');
    const parts = content.map((block) => estimateTokens({ ...assistant, content: [block] }));
    expect(calls).toMatchObject({ count: 5, tokens: parts.reduce((sum, tokens) => sum + tokens, 0) });
    const bash = calls.items!.find((item) => item.label === 'functions.bash')!;
    expect(bash).toMatchObject({ count: 4, tokens: parts.slice(0, 4).reduce((sum, tokens) => sum + tokens, 0) });
    expect(bash.items).toEqual([
      { label: 'npm', count: 2, tokens: parts[0] + parts[1] },
      { label: 'rg', count: 1, tokens: parts[2] },
      { label: 'Unknown command', count: 1, tokens: parts[3] },
    ].sort((a, b) => b.tokens - a.tokens));
    expect(calls.items!.find((item) => item.label === 'read')).toMatchObject({ count: 1, tokens: parts[4] });
    expect(section(breakdown, 'assistant')).toMatchObject({ count: 0, tokens: 0, items: [] });
    expect(section(breakdown, 'results')).toMatchObject({ count: 0, tokens: 0 });
    expect(breakdown.largestContributors.every((item) => item.label.startsWith('Tool call ·'))).toBe(true);
    expect(JSON.stringify(breakdown)).not.toMatch(/secret|private|--token/);
    expect(breakdown.sections.map((entry) => entry.id)).toEqual(['instructions', 'definitions', 'user', 'assistant', 'calls', 'results', 'summaries', 'other']);
  });

  it('groups visible manual shell executions and keeps legacy orphaned bash results', () => {
    const messages: any[] = [
      { role: 'bashExecution', command: 'cd /work && grep pattern file', output: 'result', timestamp: 0 },
      { role: 'bashExecution', command: 'npm test', output: 'hidden', excludeFromContext: true, timestamp: 0 },
      { role: 'toolResult', toolName: 'bash', content: [{ type: 'text', text: 'old output' }], timestamp: 0 },
    ];
    const results = section(getContextBreakdown({ state: { tools: [], messages } } as any), 'results');
    expect(results.count).toBe(2);
    expect(results.items!.find((item) => item.label === 'Shell executions')!.items![0].label).toBe('grep');
    expect(results.items!.find((item) => item.label === 'bash')!.items![0].label).toBe('Unknown command');
  });

  it('estimates images without counting base64 bytes or returning message content', () => {
    const image: any = { role: 'user', content: [{ type: 'image', mimeType: 'image/png', data: 'private'.repeat(10000) }], timestamp: 0 };
    const breakdown = getContextBreakdown({ state: { tools: [], messages: [image] } } as any);
    expect(section(breakdown, 'user').tokens).toBe(estimateTokens(image));
    expect(section(breakdown, 'user').tokens).toBeLessThan(10000);
    expect(JSON.stringify(breakdown)).not.toContain('private');
  });
});

describe('context snapshots', () => {
  it('preserves SDK usage and cumulative stats without replacing them with estimates', () => {
    const stats = { totalMessages: 30, tokens: { input: 9000 }, cost: 1 };
    const context = getContextInfo({ systemPrompt: 'prompt', getAllTools: () => [tool('read')],
      getContextUsage: () => ({ tokens: 12345, contextWindow: 100000, percent: 12.345 }), getSessionStats: () => stats }, { details: true });
    expect(context).toMatchObject({ tokens: 12345, percent: 12.345, stats, breakdown: { sections: expect.any(Array) } });
    expect(context!.toolTokens).toBe(section(context!.breakdown!, 'definitions').tokens);
  });
  it('retains estimated details when SDK usage is unknown after compaction', () => {
    const context = getContextInfo({ getContextUsage: () => ({ tokens: null, contextWindow: 100000, percent: null }), systemPrompt: 'prompt' }, { details: true });
    expect(context).toMatchObject({ tokens: null, percent: null, breakdown: { sections: expect.any(Array) } });
  });
  it('degrades to aggregate usage if details are unavailable', () => {
    const context = getContextInfo({ getContextUsage: () => ({ tokens: 10, contextWindow: 1000, percent: 1 }),
      sessionManager: { buildSessionContext: () => { throw new Error('unavailable'); } } }, { details: true });
    expect(context).toMatchObject({ tokens: 10, percent: 1 });
    expect(context!.breakdown).toBeUndefined();
    expect(getContextInfo({})).toBeUndefined();
  });
});

describe('fast context snapshot', () => {
  it('does not walk history or compute statistics until details are requested', () => {
    const buildSessionContext = vi.fn(() => ({ messages: [] }));
    const getSessionStats = vi.fn(() => ({ totalMessages: 1000, tokens: {}, cost: 0 }));
    const session = { systemPrompt: 'prompt', sessionManager: { buildSessionContext }, getSessionStats,
      getContextUsage: () => ({ tokens: 200, contextWindow: 1000, percent: 20 }) };
    const summary = getContextInfo(session);
    expect(summary).toMatchObject({ tokens: 200, percent: 20 });
    expect(summary!.breakdown).toBeUndefined();
    expect(summary!.stats).toBeUndefined();
    expect(buildSessionContext).not.toHaveBeenCalled();
    expect(getSessionStats).not.toHaveBeenCalled();
    expect(getContextInfo(session, { details: true })!.breakdown).toBeDefined();
    expect(buildSessionContext).toHaveBeenCalledOnce();
    expect(getSessionStats).toHaveBeenCalledOnce();
  });
});
