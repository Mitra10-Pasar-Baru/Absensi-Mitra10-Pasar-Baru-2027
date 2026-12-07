# Pengujian lokal

Folder ini hanya untuk pengembang. Tidak dipakai di Supabase produksi.

- `supabase-stub.sql` meniru role (`anon`, `authenticated`) dan skema `auth` Supabase di PostgreSQL biasa.
- `reset-db.sh` membuat ulang database `absensi` (Postgres lokal di port 54322) dari stub + migrasi.
- `test.sql` menguji logika database: aktivasi, aturan atasan, scan masuk/pulang/telat/ganda/shift malam, batasan akses per peran, pengajuan + approval lewat QR, eskalasi, koreksi absen, rekap.
  ```sh
  ./dev/reset-db.sh && psql -h /var/tmp/pg -p 54322 -U postgres -d absensi -f dev/test.sql
  ```
- `seed-demo.sql` mengisi data contoh (kata sandi semua akun contoh: `rahasia1`).
- `mock-supabase.mjs` server tiruan Supabase (REST + Auth minimal) di port 54321 agar aplikasi bisa dicoba di browser tanpa akun Supabase:
  ```sh
  node dev/mock-supabase.mjs   # mencetak anon key
  # .env.local: VITE_SUPABASE_URL=http://localhost:54321, VITE_SUPABASE_ANON_KEY=<anon key>
  npm run dev
  ```
  Server tiruan ini hanya mendukung query yang dipakai aplikasi dan tidak aman untuk produksi.
- **Simulasi tanpa server** (`npm run build:demo` → folder `dist-demo/`): seluruh aplikasi berjalan di browser dengan
  PostgreSQL WebAssembly (PGlite) yang memuat migrasi + `seed-demo.sql` + `src/demo/seed-extra.sql`. Ada tombol masuk cepat
  per peran, pilihan QR pengganti kamera, dan menu "SIMULASI" (ganti akun, tablet pintu, reset data). Kode demo ada di
  `src/demo/` dan tidak ikut di build produksi.
