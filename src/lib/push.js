// Notifikasi push: daftarkan HP ini agar menerima notifikasi walau aplikasi tertutup.
import { rpc } from './supabase.js';

export const VAPID_PUBLIC = 'BOIkU4OmyoCtiOyfLZl6xuxOl2Yz-G7Wq2xVy-lkVPNfi8VQGBQGl5ow857J_UZrpTWdGobTHO-QcxSOIcNkxto';

const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/** 'ok' | 'unsupported' | 'ios-install' | 'denied' | 'default' | 'granted' */
export function pushSupport() {
  if (isIOS() && !standalone()) return 'ios-install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  return Notification.permission; // default | granted | denied
}

function keyBytes(b64) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function registration() {
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('Service worker belum siap. Muat ulang aplikasi lalu coba lagi.')), 10000))]);
  return reg;
}

/** Langganan push HP ini. null = belum ada; undefined = belum bisa dipastikan (service worker lambat), jangan tampilkan ajakan. */
export async function currentSub() {
  if (pushSupport() !== 'granted') return null;
  try { return await (await registration()).pushManager.getSubscription(); } catch { return undefined; }
}

const OFF = 'push-dimatikan';
const offFlag = (v) => { try { if (v) localStorage.setItem(OFF, '1'); else localStorage.removeItem(OFF); } catch { /* abaikan */ } };
const isOff = () => { try { return localStorage.getItem(OFF) === '1'; } catch { return false; } };

let healing = null;
/**
 * Izin notifikasi sudah diberikan tapi langganan HP ini hilang (Chrome kadang membuangnya, mis. setelah data situs
 * dibersihkan atau aplikasi dipasang ulang): daftarkan ulang diam-diam tanpa bertanya lagi.
 * Tidak dilakukan bila pengguna sendiri menekan "Matikan" di menu Notifikasi.
 */
export function healPush() {
  if (!healing) healing = (async () => {
    const sub = await currentSub();
    if (sub !== null || isOff()) return sub;
    try {
      const reg = await registration();
      const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC) });
      await save(s);
      return s;
    } catch { return null; }
  })().finally(() => { setTimeout(() => { healing = null; }, 5000); });
  return healing;
}

async function save(sub) {
  const j = sub.toJSON();
  await rpc('push_subscribe', { p_endpoint: sub.endpoint, p_p256dh: j.keys?.p256dh || b64(sub.getKey('p256dh')), p_auth: j.keys?.auth || b64(sub.getKey('auth')), p_ua: navigator.userAgent });
}

/** Minta izin, daftarkan HP ini, simpan ke server. */
export async function enablePush() {
  const st = pushSupport();
  if (st === 'ios-install') throw new Error('Di iPhone, pasang dulu aplikasi ke Layar Utama (Bagikan → Tambah ke Layar Utama), lalu buka dari ikon tersebut.');
  if (st === 'unsupported') throw new Error('Browser ini belum mendukung notifikasi. Gunakan Google Chrome.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Izin notifikasi ditolak. Buka pengaturan situs di Chrome (ikon gembok) → Notifikasi → Izinkan.');
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  if (sub && b64(sub.options.applicationServerKey || new ArrayBuffer(0)) !== VAPID_PUBLIC) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC) });
  await save(sub);
  offFlag(false);
  return sub;
}

export async function disablePush() {
  offFlag(true);
  const sub = await currentSub();
  if (!sub) return;
  try { await rpc('push_unsubscribe', { p_endpoint: sub.endpoint }); } finally { await sub.unsubscribe(); }
}

/** Saat aplikasi dibuka: bila izin sudah diberikan, pastikan langganan HP ini tercatat untuk akun yang sedang masuk. */
export async function syncPush() {
  try { const sub = await healPush(); if (sub) await save(sub); } catch { /* abaikan */ }
}

/** Pemberitahuan wajib untuk TL/Manager/HR/SM (yang memutuskan pengajuan). */
export const pushRequired = (p) => !!(p && (p.has_subordinates || p.is_admin || ['team_leader', 'manager', 'hr', 'store_manager'].includes(p.role)));

/** Saat keluar: HP ini berhenti menerima notifikasi untuk akun ini (izin browser tetap). */
export async function stopPushForAccount() {
  try { const sub = await currentSub(); if (sub) await Promise.race([rpc('push_unsubscribe', { p_endpoint: sub.endpoint }), new Promise((r) => setTimeout(r, 3000))]); } catch { /* abaikan */ }
}
