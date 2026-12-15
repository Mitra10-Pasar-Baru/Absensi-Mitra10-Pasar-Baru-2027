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

// Ketukan notifikasi membuka halaman di dalam Sales Center (banner MITRA10 tetap tampil).
// Versi live (folder absensi/) dibuka lewat Sales Center › ABSENSI › Aplikasi Absensi; versi uji tetap langsung.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const hash = (e.notification.data && e.notification.data.url) || '#/';
  const h = hash.startsWith('#') ? hash : '#' + hash;
  const base = self.registration.scope;
  const sc = base.match(/^(.*\/)absensi\/$/);
  const target = sc ? sc[1] + '#/absensi/aplikasi-absensi' + (h === '#/' ? '' : h.slice(1)) : base + h;
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const nested = list.filter((c) => c.url.startsWith(base) && c.frameType === 'nested');
    const top = list.filter((c) => c.frameType !== 'nested');
    // 1) Sales Center sudah terbuka dengan Aplikasi Absensi di dalamnya: pindah halaman di dalamnya.
    const scWin = sc && nested.length && top.find((c) => c.url.startsWith(sc[1]) && !c.url.startsWith(base));
    if (scWin) {
      for (const c of nested) { try { c.postMessage({ type: 'buka', hash: h }); } catch { /* abaikan */ } }
      try { await scWin.focus(); } catch { /* abaikan */ }
      return;
    }
    // 2) Absensi terbuka sendiri (aplikasi terpasang / versi uji): pakai jendela itu.
    for (const c of top) {
      if (c.url.startsWith(base)) {
        try { await c.focus(); } catch { /* abaikan */ }
        try { c.postMessage({ type: 'buka', hash: h }); } catch { /* abaikan */ }
        try { await c.navigate(base + h); } catch { /* abaikan */ }
        return;
      }
    }
    // 3) Belum terbuka: buka Sales Center (live) atau absensi (uji).
    await self.clients.openWindow(target);
  })());
});
