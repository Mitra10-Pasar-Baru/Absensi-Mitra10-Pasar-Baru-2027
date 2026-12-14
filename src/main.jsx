import { render } from 'preact';
import { QueryClientProvider } from '@tanstack/react-query';
import { registerSW } from 'virtual:pwa-register';
import { queryClient } from './lib/query.js';
import App from './app.jsx';
import './styles.css';
import { reloadOnce } from './components/Guard.jsx';

// File halaman lama hilang setelah update: muat ulang sekali agar memakai versi baru (bukan layar putih).
window.addEventListener('vite:preloadError', (e) => { if (reloadOnce()) e.preventDefault(); });

// Simpan prompt pasang aplikasi sedini mungkin (dipakai banner "Tambahkan ke layar utama").
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__bip = e; });

render(<QueryClientProvider client={queryClient}><App /></QueryClientProvider>, document.getElementById('app'));

if (import.meta.env.VITE_DEMO === '1') import('./demo/DemoBar.jsx').then((m) => m.mount());
else if (import.meta.env.PROD) {
  // Cek versi baru tiap 15 menit (tablet pintu terbuka berhari-hari tanpa navigasi, jadi pembaruan tidak terdeteksi).
  // autoUpdate: versi baru langsung aktif dan halaman dimuat ulang; antrean scan tersimpan di perangkat.
  registerSW({ immediate: true, onRegisteredSW(_url, reg) {
    if (!reg) return;
    window.__swReg = reg;
    setInterval(() => { if (navigator.onLine) reg.update().catch(() => {}); }, 15 * 60_000);
  } });
}
