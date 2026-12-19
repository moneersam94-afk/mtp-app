/* Web Push only. Do not cache authenticated pages or account data. */
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let message;
  try {
    message = event.data?.json();
  } catch {
    message = null;
  }
  const english = message?.lang === 'en';
  const path = english ? '/en/account/notifications' : '/account/notifications';
  const title = english ? 'New notification' : 'إشعار جديد';
  const body = english ? 'Open the app to view the details.' : 'افتح التطبيق لعرض التفاصيل.';
  const tag =
    typeof message?.tag === 'string' && /^notification-\d{1,18}$/.test(message.tag)
      ? message.tag
      : undefined;
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      ...(tag ? { tag } : {}),
      icon: '/icons/icon-192.png',
      lang: english ? 'en' : 'ar',
      dir: english ? 'ltr' : 'rtl',
      data: { path },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path =
    event.notification.data?.path === '/en/account/notifications'
      ? '/en/account/notifications'
      : '/account/notifications';
  const url = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = windows.find((client) => client.url === url);
      if (existing) return existing.focus();
      return self.clients.openWindow(url);
    })(),
  );
});
