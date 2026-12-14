import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

// Penanda versi yang terlihat di Menu (untuk memastikan tablet/HP sudah memakai versi terbaru).
const BUILD = (() => { try { return execSync('git rev-parse --short HEAD').toString().trim(); } catch { return 'dev'; } })() + ' · ' + new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');

// Mode demo: kemas pglite.data sebagai modul JS (gzip + base64) untuk hosting pratinjau.
const pgliteFs = () => ({
  name: 'demo-pglite-fs',
  apply: 'build',
  generateBundle() {
    const file = createRequire(import.meta.url).resolve('@electric-sql/pglite').replace(/index\.(c?js)$/, 'pglite.data');
    const b64 = gzipSync(readFileSync(file), { level: 9 }).toString('base64');
    this.emitFile({ type: 'asset', fileName: 'assets/pglite-fs.js', source: `export default "${b64}";\n` });
  },
});

// Build publik tidak boleh membawa data karyawan asli.
const cekTanpaDataAsli = () => {
  const dir = new URL('./src/demo/data/', import.meta.url);
  if (existsSync(dir) && readdirSync(dir).some((f) => f.endsWith('.sql')))
    throw new Error('build:publik dibatalkan: hapus dulu src/demo/data/*.sql (data karyawan asli).');
};

export default defineConfig(({ mode }) => (mode === 'publik' && cekTanpaDataAsli(), {
  base: './',
  define: { __BUILD__: JSON.stringify(BUILD) },
  plugins: [
    (mode === 'demo' || mode === 'publik') && pgliteFs(),
    preact(), // juga mengarahkan pustaka React (TanStack Query, FullCalendar) ke Preact agar tetap ringan
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png', 'push-sw.js'],
      manifest: {
        name: 'Absensi Mitra10 Pasar Baru',
        short_name: 'Absensi',
        lang: 'id',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#f4f5f7',
        theme_color: '#1f6feb',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // File aplikasi disimpan di perangkat sehingga tablet pintu tetap terbuka saat internet putus.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        globIgnores: ['**/pglite-*', '**/backend-*'], // database simulasi (mode demo) tidak di-cache
        navigateFallback: 'index.html',
        runtimeCaching: [],
        importScripts: ['push-sw.js'], // penanganan notifikasi push saat aplikasi tertutup
      },
    }),
  ],
  optimizeDeps: { exclude: ['@electric-sql/pglite'] }, // hanya dipakai mode demo
  build: { target: 'es2020', chunkSizeWarningLimit: 900 },
}));
