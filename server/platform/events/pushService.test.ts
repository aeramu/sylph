import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateRequestDetails, generateVAPIDKeys, type sendNotification } from 'web-push';
import { createPushService } from './pushService.ts';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'push-'));
  dirs.push(dir);
  const file = join(dir, 'push.json');
  const send = vi.fn<typeof sendNotification>();
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/test', keys: {
    auth: Buffer.alloc(16).toString('base64url'), p256dh: generateVAPIDKeys().publicKey,
  } };
  return { file, send, sub, service: createPushService(file, send) };
}

it('persists opt-in and signs encrypted notifications without connected pages', async () => {
  const { service, sub, file, send } = setup();
  expect(service.subscribe(sub)).toBe(true);
  service.subscribe(sub);
  const restarted = createPushService(file, send);
  expect(restarted.publicKey()).toBe(service.publicKey());
  const sessionId = 'abc';
  await restarted.publish({ sessionId, type: 'extension_ui_request', method: 'notify' });
  await restarted.publish({ sessionId, type: 'message_end', message: { stopReason: 'error' } });
  await restarted.publish({ sessionId, type: 'agent_end' });
  expect(send).toHaveBeenCalledTimes(1);
  const [target, payload, options] = send.mock.calls[0];
  if (typeof payload !== 'string') throw new Error('Expected a JSON notification payload');
  expect(JSON.parse(payload)).toMatchObject({ sessionId, title: 'Sylph hit a problem' });
  const request = generateRequestDetails(target, payload, options);
  expect(request.body?.toString()).not.toContain('Sylph');
  expect(request.headers.Authorization).toBeTruthy();
  restarted.remove(sub.endpoint);
  await restarted.publish({ sessionId, type: 'agent_end' });
  expect(send).toHaveBeenCalledTimes(1);
});

it('rejects arbitrary destinations and prunes expired subscriptions', async () => {
  const { service, sub, send } = setup();
  expect(service.subscribe({ ...sub, endpoint: 'https://localhost/test' })).toBe(false);
  service.subscribe(sub);
  send.mockRejectedValueOnce({ statusCode: 410 });
  const event = { sessionId: 'abc', type: 'extension_ui_request', method: 'confirm' };
  await service.publish(event);
  await service.publish(event);
  expect(send).toHaveBeenCalledTimes(1);
});
