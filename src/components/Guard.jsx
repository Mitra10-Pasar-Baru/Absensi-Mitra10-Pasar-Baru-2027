import { Component } from 'preact';

// Halaman gagal dimuat setelah aplikasi diperbarui (file lama sudah diganti): muat ulang sekali otomatis.
const CHUNK = /dynamically imported module|Importing a module script failed|error loading dynamically|Unable to preload CSS/i;
const KEY = 'reload-chunk-at';
export function reloadOnce() {
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch { /* abaikan */ }
  location.reload();
  return true;
}

/** Penjaga halaman: bila satu halaman error, tampilkan tombol muat ulang, bukan layar putih. */
export default class Guard extends Component {
  state = { err: null };
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err) {
    if (CHUNK.test(String(err && (err.message || err)))) reloadOnce();
    try { console.error('[halaman error]', err); } catch { /* abaikan */ }
  }
  render({ children }, { err }) {
    if (!err) return children;
    return (
      <div class="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">
        <div class="text-4xl">⚠️</div>
        <b>Halaman ini gagal dimuat</b>
        <p class="text-sm text-base-content/60">Biasanya karena sinyal putus atau aplikasi baru diperbarui.</p>
        <button class="btn btn-primary" onClick={() => location.reload()}>Muat ulang</button>
        <a class="btn btn-ghost btn-sm" href="#/" onClick={() => this.setState({ err: null })}>Ke Beranda</a>
      </div>
    );
  }
}
