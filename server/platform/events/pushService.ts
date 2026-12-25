import fs from 'node:fs';
import path from 'node:path';
import { generateVAPIDKeys, sendNotification, type PushSubscription, type VapidKeys } from 'web-push';
import { SYLPH_DIR } from '../../config.ts';
import { notificationForSessionEvent } from '../../../shared/notifications.ts';

interface Store {
  keys: VapidKeys;
  subscriptions: PushSubscription[];
}

// Never turn a client-supplied subscription into an arbitrary outbound request.
export function validSubscription(value: PushSubscription): boolean {
  try {
    const url = new URL(value.endpoint);
    return url.href === value.endpoint && url.href.length < 4096 && url.protocol === 'https:'
      && !url.port && !url.username && !url.password && !url.hash
      && /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/.test(url.hostname)
      && /^[\w-]{87}$/.test(value.keys.p256dh) && /^[\w-]{22}$/.test(value.keys.auth);
  } catch { return false; }
}

export function createPushService(file: string, send = sendNotification) {
  let store: Store | undefined;
  const failed = new Set<string>();
  function save(next: Store) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
    store = next;
  }
  function load(): Store {
    if (!store) {
      if (fs.existsSync(file)) store = JSON.parse(fs.readFileSync(file, 'utf8'));
      else save({ keys: generateVAPIDKeys(), subscriptions: [] });
    }
    return store!;
  }
  function update(endpoint: string, subscription?: PushSubscription) {
    const current = load();
    const subscriptions = current.subscriptions.filter(s => s.endpoint !== endpoint);
    if (subscription) subscriptions.push(subscription);
    save({ ...current, subscriptions });
  }
  return {
    publicKey: () => load().keys.publicKey,
    subscribe(sub: PushSubscription) {
      if (!validSubscription(sub)) return false;
      const { endpoint, keys: { auth, p256dh } } = sub;
      update(endpoint, { endpoint, keys: { auth, p256dh } });
      return true;
    },
    remove: (endpoint: string) => update(endpoint),
    async publish(event: { sessionId?: string; type?: string; method?: string; message?: { stopReason?: string }; willRetry?: boolean }) {
      const id = event.sessionId;
      if (!id) return;
      if (event.type === 'agent_start') failed.delete(id);
      if (event.type === 'message_end' && event.message?.stopReason === 'error') failed.add(id);
      if (event.type !== 'agent_end' && event.type !== 'extension_ui_request') return;
      const notification = notificationForSessionEvent(event, undefined, failed.has(id));
      if (event.type === 'agent_end') failed.delete(id);
      if (!notification || event.willRetry || (!store && !fs.existsSync(file))) return;
      const { keys, subscriptions } = load();
      await Promise.all(subscriptions.map(async sub => {
        try {
          await send(sub, JSON.stringify(notification), {
            TTL: 300, timeout: 10000,
            vapidDetails: { ...keys, subject: process.env.SYLPH_PUSH_SUBJECT || 'mailto:admin@example.com' },
          });
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            if (load().subscriptions.includes(sub)) update(sub.endpoint);
          } else console.warn('[push] Notification failed:', status ?? 'transport error');
        }
      }));
    },
  };
}

export const pushService = createPushService(path.join(SYLPH_DIR, 'push.json'));
