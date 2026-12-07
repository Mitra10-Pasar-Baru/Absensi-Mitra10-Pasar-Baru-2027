import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';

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

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [
    mode === 'demo' && pgliteFs(),
    preact(), // juga mengarahkan pustaka React (TanStack Query, FullCalendar) ke Preact agar tetap ringan
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png'],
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
      },
    }),
  ],
  optimizeDeps: { exclude: ['@electric-sql/pglite'] }, // hanya dipakai mode demo
  build: { target: 'es2020', chunkSizeWarningLimit: 900 },
}));
