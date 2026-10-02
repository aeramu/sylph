import { describe, expect, it, vi } from 'vitest';
import { syncSessionModelMetadata } from './modelMetadata.ts';

describe('session model metadata', () => {
  function fixture() {
    const model = { provider: 'openai-codex', id: 'gpt-6.1-sol', contextWindow: 272000 };
    const latest = { ...model, contextWindow: 1050000 };
    const agent = { state: { model } };
    return { model, latest, session: { get model() { return agent.state.model; }, agent, isStreaming: false, modelRuntime: { getModel: vi.fn(() => latest) }, setModel: vi.fn() } };
  }
  it('updates limits without mutating shared objects, recording a switch, or changing effort', () => {
    const { session, model, latest } = fixture();
    expect(syncSessionModelMetadata(session)).toBe(true);
    expect(session.model).toBe(latest);
    expect(session.model.contextWindow).toBe(1050000);
    expect(model.contextWindow).toBe(272000);
    expect(session.setModel).not.toHaveBeenCalled();
    expect(syncSessionModelMetadata(session)).toBe(false);
  });
  it('defers streaming sessions until idle', () => {
    const { session, model } = fixture();
    session.isStreaming = true;
    expect(syncSessionModelMetadata(session)).toBe(false);
    expect(model.contextWindow).toBe(272000);
    session.isStreaming = false;
    expect(syncSessionModelMetadata(session)).toBe(true);
  });
  it('keeps removed models intact', () => {
    const { session, model } = fixture();
    session.modelRuntime.getModel.mockReturnValue(undefined as any);
    expect(syncSessionModelMetadata(session)).toBe(false);
    expect(model.contextWindow).toBe(272000);
  });
});
