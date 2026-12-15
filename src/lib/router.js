import { useEffect, useState } from 'preact/hooks';

export function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(qs || '')) };
}

export function useRoute() {
  const [r, setR] = useState(parseHash());
  useEffect(() => {
    const on = () => { setR(parseHash()); window.scrollTo(0, 0); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return r;
}

export const go = (path) => { location.hash = path; };
export const back = (fallback = '/') => { history.length > 1 ? history.back() : go(fallback); };

// Cocokkan pola seperti '/pengajuan/:id'
export function match(pattern, path) {
  const a = pattern.split('/'), b = path.split('/');
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

export const appUrl = (hashPath) => `${location.origin}${location.pathname}#${hashPath}`;

// Absensi dibuka langsung, bukan di dalam Sales Center (mis. dari ketukan notifikasi atau link):
// pindah ke Sales Center › ABSENSI › Aplikasi Absensi dengan halaman yang sama, agar banner MITRA10 tetap tampil.
// Hanya versi live (folder absensi/) di tab browser; tidak untuk aplikasi yang dipasang sendiri, versi uji, atau tablet.
export function keSalesCenter() {
  let framed = false; try { framed = window.self !== window.top; } catch { framed = true; }
  if (framed) return false;
  if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true) return false;
  const m = location.pathname.match(/^(.*\/)absensi\/(index\.html)?$/);
  if (!m) return false;
  const sub = location.hash.replace(/^#/, '');
  location.replace(`${m[1]}#/absensi/aplikasi-absensi${sub && sub !== '/' ? sub : ''}`);
  return true;
}
