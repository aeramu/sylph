import { beforeEach, expect, it, vi } from 'vitest';
import { getContextInfo, getOrInitRuntime } from '../../../integrations/pi/runtime/runtimeManager.ts';
import { getSessionDetail, getSessionContextDetails } from './sessionDetailService.ts';

vi.mock('../../../integrations/pi/runtime/runtimeManager.ts', () => ({
  getContextInfo: vi.fn(() => ({ tokens: 200, contextWindow: 1000, percent: 20 })),
  getOrInitRuntime: vi.fn(), getActiveRuntime: vi.fn(), getSessionEventSequence: () => 7,
}));
vi.mock('../workspace/workspaceBindingRepository.ts', () => ({ getSessionBinding: () => undefined }));
vi.mock('../../questions/interruptedQuestionService.ts', () => ({
  reconstructInterruptedQuestion: () => undefined, resumeInterruptedQuestion: vi.fn(),
}));
vi.mock('../../interactions/uiRequestBroker.ts', () => ({ getPendingUiRequests: () => [], resolveUiRequest: vi.fn() }));
vi.mock('../../interactions/sessionStatusStore.ts', () => ({ getSessionStatuses: () => ({}) }));
vi.mock('../../artifacts/artifactPresentationRequests.ts', () => ({ getPendingArtifactRequest: () => undefined, acknowledgeArtifactRequest: vi.fn() }));
vi.mock('../../../integrations/pi/runtime/pendingUserMessages.ts', () => ({ getPendingUserMessages: () => [] }));

const messages = [{ role: 'user', content: 'Full history remains available' }];
const session = { messages, state: {}, sessionManager: {
  getBranch: () => messages.map(message => ({ type: 'message', message })),
} };
beforeEach(() => { vi.clearAllMocks(); vi.mocked(getOrInitRuntime).mockResolvedValue({ session }); });

it('returns unchanged history with only a fast context snapshot on session open', async () => {
  const result = await getSessionDetail('a');
  expect(result.messages).toEqual(session.messages);
  expect(result.eventSeq).toBe(7);
  expect(getContextInfo).toHaveBeenCalledExactlyOnceWith(session);
});

it('requests expensive context details only through the explicit detail service', async () => {
  const result = await getSessionContextDetails('a');
  expect(getOrInitRuntime).toHaveBeenCalledExactlyOnceWith('a');
  expect(getContextInfo).toHaveBeenCalledExactlyOnceWith(session, { details: true });
  expect(result.context).toMatchObject({ tokens: 200 });
});
