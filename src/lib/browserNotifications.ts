export type BrowserNotificationState =
  | { supported: false; permission: 'unsupported'; enabled: false }
  | { supported: true; permission: NotificationPermission; enabled: boolean };

import type { SylphNotification } from '../../shared/notifications';
export { notificationForSessionEvent, type SylphNotification } from '../../shared/notifications';

const STORAGE_KEY = 'sylph.notifications.enabled';
const PUSH_KEY = 'sylph.notifications.push';

export function pushSupported() {
  return import.meta.env.PROD && notificationsSupported() && 'serviceWorker' in navigator && 'PushManager' in window;
}

export function pushEnabled() {
  try { return pushSupported() && localStorage.getItem(PUSH_KEY) === 'true'; }
  catch { return false; }
}

async function syncSubscription(sub: PushSubscription, method: 'POST' | 'DELETE') {
  const response = await fetch('/api/push/subscription', {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sub),
  });
  if (!response.ok) throw new Error('Push subscription sync failed');
}

export async function enablePush() {
  const registration = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const response = await fetch('/api/push/key');
  if (!response.ok) throw new Error('Push key unavailable');
  const { publicKey } = await response.json();
  const sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  await syncSubscription(sub, 'POST');
  localStorage.setItem(PUSH_KEY, 'true');
}

export async function restorePush(registration: ServiceWorkerRegistration) {
  if (!pushEnabled() || !getBrowserNotificationState().enabled) return;
  const sub = await registration.pushManager.getSubscription();
  if (sub) await syncSubscription(sub, 'POST');
  else localStorage.removeItem(PUSH_KEY);
}

function notificationsSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

function preferenceEnabled() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function savePreference(enabled: boolean) {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(enabled));
  } catch {
    // A private browsing policy can disable storage. Permission still remains
    // under the browser's control, so simply treat the preference as off.
  }
}

export function getBrowserNotificationState(): BrowserNotificationState {
  if (!notificationsSupported()) return { supported: false, permission: 'unsupported', enabled: false };
  return {
    supported: true,
    permission: Notification.permission,
    enabled: Notification.permission === 'granted' && preferenceEnabled(),
  };
}

export async function enableBrowserNotifications(): Promise<BrowserNotificationState> {
  if (!notificationsSupported()) return getBrowserNotificationState();
  const permission = await Notification.requestPermission();
  savePreference(permission === 'granted');
  return getBrowserNotificationState();
}

export async function disableBrowserNotifications(): Promise<BrowserNotificationState> {
  if (pushSupported()) {
    const registration = await navigator.serviceWorker.getRegistration();
    const sub = await registration?.pushManager.getSubscription();
    if (sub) {
      await syncSubscription(sub, 'DELETE');
      await sub.unsubscribe();
    }
    localStorage.removeItem(PUSH_KEY);
  }
  if (typeof window !== 'undefined') savePreference(false);
  return getBrowserNotificationState();
}

function openSession(sessionId?: string) {
  window.focus();
  if (sessionId) window.dispatchEvent(new CustomEvent('sylph:open-session', { detail: { sessionId } }));
}

/** Show a system notification only when Sylph is not already the focused tab. */
export async function showBrowserNotification(notification: SylphNotification): Promise<boolean> {
  const state = getBrowserNotificationState();
  if (!state.supported || !state.enabled || pushEnabled()) return false;
  if (document.visibilityState === 'visible' && document.hasFocus()) return false;

  const options: NotificationOptions = {
    body: notification.body,
    icon: '/favicon.svg',
    tag: notification.tag,
    data: { sessionId: notification.sessionId },
  };

  // Service-worker notifications also work for installed mobile PWAs. Fall
  // back to the page API in development, where Sylph intentionally unregisters
  // its service worker to prevent stale Vite assets.
  if ('serviceWorker' in navigator) {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration) {
      await registration.showNotification(notification.title, options);
      return true;
    }
  }

  const nativeNotification = new Notification(notification.title, options);
  nativeNotification.onclick = () => {
    nativeNotification.close();
    openSession(notification.sessionId);
  };
  return true;
}
