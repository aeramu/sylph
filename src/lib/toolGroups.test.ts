import { describe, expect, it } from 'vitest';
import { groupToolMessages } from './toolGroups';
import type { ChatMessage } from '../types';

const call = (id: string, content = ''): ChatMessage => ({
  id, role: 'assistant', content, tools: [{ id, name: 'read', status: 'success' }],
});
const thought = (id: string, content = ''): ChatMessage => ({ id, role: 'assistant', content, thinking: id });

describe('groupToolMessages', () => {
  it('combines adjacent calls after commentary and preserves source messages', () => {
    const messages = [call('a', 'Checking files'), call('b'), call('c')];
    const rows = groupToolMessages(messages);
    expect(rows.map(row => row.kind)).toEqual(['message', 'work']);
    expect(rows[1]).toMatchObject({ items: messages.map(message => ({ kind: 'tool', tool: message.tools![0] })) });
    expect(messages[0].tools).toHaveLength(1);
  });

  it('keeps text, images, errors, user messages and turn chips between groups', () => {
    const boundaries: ChatMessage[] = [
      call('text', 'Next step'),
      { ...call('image'), images: [{ url: 'image.png', mimeType: 'image/png' }] },
      { ...call('error'), errorMessage: 'Failed' },
      { id: 'user', role: 'user', content: 'Wait' },
    ];
    for (const boundary of boundaries) {
      const rows = groupToolMessages([call('a'), boundary]);
      expect(rows[0]).toMatchObject({ kind: 'work', items: [{ kind: 'tool' }] });
      expect(rows[1].kind).toBe('message');
    }
    expect(groupToolMessages([call('a'), call('b')], index => index === 0).map(row => row.kind))
      .toEqual(['work', 'turn', 'work']);
  });

  it('preserves thought/tool order and joins the final thought before answer text', () => {
    const rows = groupToolMessages([thought('a'), call('b'), thought('c', 'Answer')]);
    expect(rows.map(row => row.kind)).toEqual(['work', 'message']);
    expect(rows[0]).toMatchObject({ items: [{ kind: 'thought' }, { kind: 'tool' }, { kind: 'thought' }] });
    expect(rows[1]).toMatchObject({ message: { content: 'Answer', thinking: undefined } });
  });

  it('keeps one thought separate from tools after intervening text and combines consecutive thoughts', () => {
    expect(groupToolMessages([{ ...call('a', 'Checking'), thinking: 'Reasoning' }]).map(row => row.kind))
      .toEqual(['work', 'message', 'work']);
    expect(groupToolMessages([thought('a'), thought('b')])).toMatchObject([
      { kind: 'work', items: [{ kind: 'thought' }, { kind: 'thought' }] },
    ]);
  });

  it('gives work items stable, message-scoped IDs with a fallback for calls without IDs', () => {
    const messages: ChatMessage[] = [
      { ...thought('a'), tools: [
        { id: 'shared-call', name: 'read', status: 'running' },
        { name: 'bash', status: 'success' },
      ] },
      { ...call('b'), tools: [{ id: 'shared-call', name: 'read', status: 'success' }] },
    ];
    const ids = (input: ChatMessage[]) => groupToolMessages(input)
      .flatMap(row => row.kind === 'work' ? row.items.map(item => item.id) : []);
    const original = ids(messages);
    expect(original).toEqual(['a:thought', 'a:tool:shared-call', 'a:tool:1', 'b:tool:shared-call']);
    expect(new Set(original).size).toBe(original.length);
    expect(ids(messages.map(message => ({
      ...message, tools: message.tools?.map(tool => ({ ...tool, output: 'updated' })),
    })))).toEqual(original);
  });

});

it('does not merge work across an invisible user-turn boundary when older history is prepended', () => {
  const recent: ChatMessage[] = [
    { id: 'u2', role: 'user', content: '' },
    call('a2'),
  ];
  const older: ChatMessage[] = [
    { id: 'u1', role: 'user', content: 'Earlier request' },
    call('a1'),
  ];
  const initial = groupToolMessages(recent);
  const combined = groupToolMessages([...older, ...recent]);
  expect(initial.filter(row => row.kind === 'work').map(row => row.id)).toEqual(['a2:tools']);
  expect(combined.filter(row => row.kind === 'work').map(row => row.id)).toEqual(['a1:tools', 'a2:tools']);
});
