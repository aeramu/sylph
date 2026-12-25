import { expect, it } from 'vitest';
import { createHistoryJobs } from './historyJobs';

const details = (status: string) => ({ job: { id: 'j', status } });
const launch = [
  { role: 'assistant', content: [{ type: 'toolCall', name: 'bg_run', id: 't', arguments: {} }] },
  { role: 'toolResult', toolCallId: 't', details: details('running') },
];
const completion = { role: 'custom', customType: 'sylph.background-jobs', details: details('completed') };

it('uses the newest known job status across pages and clears it on session switch', () => {
  const jobs = createHistoryJobs();
  jobs.reset({ messages: [completion] });
  jobs.prepend([{ role: 'toolResult', details: details('running') }]);
  expect(jobs.prepend(launch)[0].tools?.[0].backgroundJob?.status).toBe('completed');
  jobs.reset({});
  expect(jobs.prepend(launch)[0].tools?.[0].backgroundJob?.status).toBe('running');
});

it('retains live updates before the launch page is loaded', () => {
  const jobs = createHistoryJobs();
  jobs.observe({ type: 'tool_execution_end', result: { details: details('failed') } });
  expect(jobs.prepend(launch)[0].tools?.[0].backgroundJob?.status).toBe('failed');
});
