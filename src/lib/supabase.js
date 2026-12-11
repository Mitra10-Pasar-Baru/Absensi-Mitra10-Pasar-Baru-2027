import { createClient } from '@supabase/supabase-js';
import { makeFetch } from './bridge.js';

// Mode demo (npm run build:demo): database contoh berjalan di browser, tanpa Supabase.
export const DEMO = import.meta.env.VITE_DEMO === '1';
const url = DEMO ? 'https://demo.absensi.invalid' : import.meta.env.VITE_SUPABASE_URL;
const key = DEMO ? 'demo' : import.meta.env.VITE_SUPABASE_ANON_KEY;
const demoFetch = import.meta.env.VITE_DEMO === '1' ? (...a) => import('../demo/backend.js').then((m) => m.demoFetch(...a)) : undefined;
export const EMAIL_DOMAIN = import.meta.env.VITE_LOGIN_EMAIL_DOMAIN || 'karyawan.mitra10pb.app';

export const configured = Boolean(url && key);
export const supabase = configured
  ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'absensi-auth' }, global: { fetch: import.meta.env.VITE_DEMO === '1' ? demoFetch : makeFetch(url, key) } })
  : null;

export const nikToEmail = (nik) => `${String(nik).trim().toLowerCase()}@${EMAIL_DOMAIN}`;

// Pesan error dari database sudah berbahasa Indonesia; rapikan sisanya.
export function errMsg(e) {
  const m = (e && (e.message || e.error_description || e.msg)) || String(e || 'Terjadi kesalahan');
  if (/Invalid login credentials/i.test(m)) return 'NIK atau kata sandi salah.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Tidak ada koneksi internet. Coba lagi.';
  if (/User already registered/i.test(m)) return 'Akun untuk NIK ini sudah ada. Minta HR membuat kode aktivasi baru bila lupa kata sandi.';
  if (/Password should be at least/i.test(m)) return 'Kata sandi minimal 6 karakter.';
  if (/JWT expired/i.test(m)) return 'Sesi berakhir, silakan login ulang.';
  return m;
}

export async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(errMsg(error));
  return data;
}

export async function select(query) {
  const { data, error } = await query;
  if (error) throw new Error(errMsg(error));
  return data;
}

// Server membatasi 1000 baris per permintaan: ambil per halaman sampai habis.
// make() harus membuat query baru (sudah diurutkan) setiap kali dipanggil.
export async function selectAll(make, page = 1000) {
  const out = [];
  for (let from = 0; ; from += page) {
    const rows = await select(make().range(from, from + page - 1));
    out.push(...rows);
    if (rows.length < page) return out;
  }
}
