import { backgroundJobsFromCustomMessage, backgroundJobsFromToolDetails, mapHistoryToMessages } from '../../lib/messages';
import type { BackgroundJobInfo } from '../../types';
import type { SessionSnapshot } from './api';
import type { SessionScopedEvent } from './createSessionStream';

/** Results may arrive before their launch is visible. Newer pages and live
 * events take precedence; within a page use the last observation of each ID. */
export function createHistoryJobs() {
  const latest = new Map<string, BackgroundJobInfo>();
  const record = (message: any, target = latest) => {
    const jobs = message?.role === 'toolResult' ? backgroundJobsFromToolDetails(message.details)
      : backgroundJobsFromCustomMessage(message);
    for (const job of jobs) target.set(job.id, job);
  };
  const reset = (snapshot: SessionSnapshot) => {
    latest.clear();
    for (const message of snapshot.messages ?? []) record(message);
    record(snapshot.streamingMessage);
  };
  const observe = (event: SessionScopedEvent) => {
    if (event.type === 'message_start' || event.type === 'message_end') record(event.message);
    if (event.type === 'tool_execution_end') {
      const result = event.result as { details?: unknown } | undefined;
      record({ role: 'toolResult', details: result?.details });
    }
  };
  const prepend = (raw: unknown[]) => {
    const page = new Map<string, BackgroundJobInfo>();
    for (const message of raw) record(message, page);
    for (const [id, job] of page) if (!latest.has(id)) latest.set(id, job);
    const mapped = mapHistoryToMessages(raw);
    for (const message of mapped) for (const tool of message.tools ?? []) {
      if (tool.name === 'bg_run' && tool.backgroundJob) {
        tool.backgroundJob = latest.get(tool.backgroundJob.id) ?? tool.backgroundJob;
      }
    }
    return mapped;
  };
  return { reset, observe, prepend };
}
