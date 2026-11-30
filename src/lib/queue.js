// Antrian scan tablet saat internet putus. Disimpan di perangkat dan dikirim ulang otomatis.
const KEY = 'kioskQueue';
const MAX = 500;

export function load() {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
}
function save(q) {
  try { localStorage.setItem(KEY, JSON.stringify(q)); }
  catch { // penuh: buang foto dari item lama agar data absen tetap tersimpan
    q.forEach((it) => { it.photo = null; });
    try { localStorage.setItem(KEY, JSON.stringify(q)); } catch { /* ignore */ }
  }
}
export function push(item) {
  const q = load();
  q.push(item);
  while (q.length > MAX) q.shift();
  save(q);
  return q.length;
}
// send(item) harus melempar error jaringan agar item tetap di antrian.
let flushing = false;
export async function flush(send) {
  if (flushing) return { sent: 0, left: load().length };
  flushing = true;
  try { return await doFlush(send); } finally { flushing = false; }
}
async function doFlush(send) {
  let q = load();
  let sent = 0;
  while (q.length) {
    const it = q[0];
    try {
      await send(it);
    } catch (e) {
      if (e && e.network) break; // masih offline
      // error lain (mis. QR tidak dikenal / kedaluwarsa): buang agar antrian tidak macet
    }
    q = load(); q.shift(); save(q); sent++;
  }
  return { sent, left: q.length };
}
