// Notifikasi push (dimuat oleh service worker Workbox lewat importScripts).
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  const title = d.title || 'Absensi Mitra10';
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || '',
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    tag: d.tag || undefined,
    renotify: !!d.tag && !d.silent,
    silent: !!d.silent,
    vibrate: [120, 60, 120],
    data: { url: d.url || '#/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const hash = (e.notification.data && e.notification.data.url) || '#/';
  const base = self.registration.scope;
  const target = base + (hash.startsWith('#') ? hash : '#' + hash);
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if (c.url.startsWith(base)) {
        try { await c.focus(); } catch { /* abaikan */ }
        try { c.postMessage({ type: 'buka', hash }); } catch { /* abaikan */ }
        try { await c.navigate(target); } catch { /* abaikan */ }
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
