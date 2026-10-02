import { describe, expect, it, vi } from 'vitest';
const { broadcast } = vi.hoisted(() => ({ broadcast: vi.fn() }));
vi.mock('../../../platform/events/sseHub.ts', () => ({ broadcast }));
import { subscribeRuntimeEvents } from './runtimeEventAdapter.ts';

describe('refreshed metadata events', () => {
  it('waits for settlement before adopting and broadcasting limits', async () => {
    const old = { provider: 'openai-codex', id: 'gpt-6.1-sol', contextWindow: 272000 };
    const latest = { ...old, contextWindow: 1050000 };
    let listener!: (event: any) => void;
    let settle!: () => void;
    const idle = new Promise<void>((resolve) => { settle = resolve; });
    const agent = { state: { model: old } };
    const session = {
      agent, get model() { return agent.state.model; }, isStreaming: true,
      modelRuntime: { getModel: () => latest },
      subscribe: (callback: typeof listener) => { listener = callback; },
      waitForIdle: () => idle,
      getContextUsage: () => ({ tokens: 100, contextWindow: agent.state.model.contextWindow, percent: 0 }),
    };
    let sequence = 0;
    subscribeRuntimeEvents({ session }, { getSessionId: () => 'session-1' } as any, { nextSequence: () => ++sequence });
    listener({ type: 'agent_end' });
    expect(session.model.contextWindow).toBe(272000);
    session.isStreaming = false;
    settle();
    await idle;
    await Promise.resolve();
    expect(session.model.contextWindow).toBe(1050000);
    expect(broadcast).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'model_metadata_updated', sessionId: 'session-1', eventSeq: 2, context: expect.objectContaining({ contextWindow: 1050000 }) }));
  });
});
