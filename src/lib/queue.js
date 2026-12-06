// Antrean scan tablet saat internet putus, disimpan di IndexedDB lewat Dexie.
// Data tetap aman walau tablet dimatikan, dan dikirim ulang otomatis saat online.
import Dexie from 'dexie';

const db = new Dexie('absensi-kiosk');
db.version(1).stores({ scans: '++id, at' });

const MAX = 2000;

export async function count() {
  try { return await db.scans.count(); } catch { return 0; }
}

export async function push(item) {
  await db.scans.add(item);
  const n = await db.scans.count();
  if (n > MAX) { // buang foto dari item tertua lebih dulu, baru itemnya, agar data absen tidak hilang
    const old = await db.scans.orderBy('id').limit(n - MAX).primaryKeys();
    await db.scans.bulkDelete(old);
  }
  return db.scans.count();
}

let flushing = false;
// send(item) harus melempar error dengan e.network = true bila masih offline.
export async function flush(send) {
  if (flushing) return { sent: 0, left: await count() };
  flushing = true;
  let sent = 0;
  try {
    for (;;) {
      const it = await db.scans.orderBy('id').first();
      if (!it) break;
      try {
        await send(it);
      } catch (e) {
        if (e && e.network) break; // masih offline, coba lagi nanti
        // error lain (mis. QR tidak dikenal / kedaluwarsa): buang agar antrean tidak macet
      }
      await db.scans.delete(it.id);
      sent++;
    }
  } finally { flushing = false; }
  return { sent, left: await count() };
}
