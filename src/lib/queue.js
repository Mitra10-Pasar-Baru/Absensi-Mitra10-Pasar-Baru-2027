// Antrean scan tablet saat internet putus, disimpan di IndexedDB lewat Dexie.
// Data tetap aman walau tablet dimatikan, dan dikirim ulang otomatis saat online.
// makeQueue(nama) membuat antrean terpisah (kiosk lama dan tablet LP-PK).
import Dexie from 'dexie';

const MAX = 2000;

export function makeQueue(name) {
  const db = new Dexie(name);
  db.version(1).stores({ scans: '++id, at' });

  async function count() {
    try { return await db.scans.count(); } catch { return 0; }
  }
  async function all() {
    try { return await db.scans.orderBy('id').toArray(); } catch { return []; }
  }
  async function push(item) {
    await db.scans.add(item);
    const n = await db.scans.count();
    if (n > MAX) { // buang item tertua agar penyimpanan tablet tidak penuh
      const old = await db.scans.orderBy('id').limit(n - MAX).primaryKeys();
      await db.scans.bulkDelete(old);
    }
    return db.scans.count();
  }
  let flushing = false;
  // send(item) harus melempar error dengan e.network = true bila masih offline.
  async function flush(send) {
    if (flushing) return { sent: 0, left: await count(), busy: true };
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
  return { count, all, push, flush };
}

// Antrean tablet kiosk lama (nama database tetap agar antrean yang ada tidak hilang).
const kiosk = makeQueue('absensi-kiosk');
export const count = kiosk.count;
export const push = kiosk.push;
export const flush = kiosk.flush;
