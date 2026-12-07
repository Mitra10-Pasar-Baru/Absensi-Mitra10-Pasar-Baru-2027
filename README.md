# Absensi QR · Mitra10 Pasar Baru

Aplikasi web ringan untuk absensi karyawan dengan QR. Dibuka dari HP lewat browser (bisa dipasang ke layar utama seperti aplikasi), tanpa perlu Play Store.

## Cara kerja

| Siapa | Yang dilakukan |
|---|---|
| **Karyawan** | Punya QR pribadi yang tetap (di HP dan di ID card). Saat datang dan pulang, tunjukkan QR ke **tablet di pintu karyawan**. Scan pertama = masuk, scan berikutnya = pulang. Tablet memotret setiap scan untuk mencegah titip absen. |
| **Karyawan** | Melihat jadwal bulanan, mengajukan tukar jadwal / cuti / sakit / izin / koreksi absen / lembur. Setelah diajukan, HP menampilkan **QR pengajuan**. |
| **Atasan langsung** | Memindai QR pengajuan di HP pemohon lalu menekan Setujui / Tolak. Bila sedang di luar, bisa memutuskan dari daftar. Bila Team Leader berhalangan (jadwal hari itu Libur/Cuti/Sakit/Izin, akun nonaktif, atau belum merespons 2 jam), Team Leader lain bisa menyetujui sebagai wakil, lalu tetap perlu persetujuan Manager. Pengajuan Manager, HR, dan Store Manager langsung berlaku tanpa approval. Jadwal otomatis berubah saat disetujui. |
| **Manager, HR & Store Manager** | Mengelola karyawan dan atasannya, membuat kode aktivasi, mencetak ID card QR, menyusun & menerbitkan jadwal bulanan, mendaftarkan tablet, melihat rekap + foto scan, mengunduh Excel. Audit log hanya HR & Store Manager. |

Rantai approval: **Staff → Team Leader → Manager**. Pengajuan Manager, HR, dan Store Manager (Erik Wijaya) langsung berlaku. Manager, HR, dan Store Manager juga bisa memutuskan pengajuan siapa pun. Bila satu bagian punya beberapa Team Leader, setiap Team Leader berwenang atas semua Staff di bagian itu (approval, jadwal, kehadiran), kapan saja.

### Batasan akses per peran

| | Staff | Team Leader | Manager | HR | Store Manager |
|---|:-:|:-:|:-:|:-:|:-:|
| QR, jadwal & absen sendiri, pengajuan | ✓ | ✓ | ✓ | ✓ | ✓ |
| Pengajuan sendiri | perlu approval | perlu approval | langsung berlaku | langsung berlaku | langsung berlaku |
| Lihat jadwal, kehadiran & rekap | sendiri | sendiri + tim | seluruh toko | seluruh toko | seluruh toko |
| Menyetujui pengajuan | | bawahan langsung (+ wakil) | semua | semua | semua |
| Susun jadwal | | tim sendiri | ✓ | ✓ | ✓ |
| Terbitkan jadwal bulan | | | ✓ | ✓ | ✓ |
| Kelola karyawan, kode aktivasi, ID card, tablet, pengaturan | | | ✓ | ✓ | ✓ |
| Audit log | | | | ✓ | ✓ |
| Mengubah data Store Manager | | | | | ✓ |

Matriks lengkap: `matriks-hak-akses.xlsx` (revisi Erik, 7 Des 2026).

Semua batasan ini dijaga di **database** (Row Level Security Supabase), bukan hanya di tampilan, jadi tidak bisa diakali dari HP.

## Menyiapkan aplikasi (sekali saja, ±30 menit)

Yang dibutuhkan: akun **Supabase** (database, gratis) dan akun **Vercel** atau **Netlify** (hosting, gratis). Keduanya bisa daftar memakai akun GitHub.

### 1. Buat database di Supabase
1. Buka https://supabase.com → **Start your project** → masuk dengan GitHub.
2. **New project**: nama `absensi-mitra10`, buat password database (simpan baik-baik), Region **Southeast Asia (Singapore)**.
3. Setelah project siap, buka **SQL Editor** → **New query**, salin seluruh isi file [`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql), tempel, lalu **Run**. Harus muncul “Success”. Ulangi dengan [`0002_aturan_approval.sql`](supabase/migrations/0002_aturan_approval.sql) lalu [`0003_hak_akses.sql`](supabase/migrations/0003_hak_akses.sql), [`0004_tl_satu_bagian.sql`](supabase/migrations/0004_tl_satu_bagian.sql), [`0005_hr_tanpa_atasan_satuan_jam.sql`](supabase/migrations/0005_hr_tanpa_atasan_satuan_jam.sql), dan [`0006_zona_brand_kategori.sql`](supabase/migrations/0006_zona_brand_kategori.sql), berurutan.
4. Buka **Authentication → Sign In / Providers → Email**, matikan **Confirm email**, lalu **Save**. (Karyawan login dengan NIK, bukan email sungguhan.)
5. Kembali ke **SQL Editor**, jalankan (ganti NIK dengan NIK Anda):
   ```sql
   select bootstrap_store_manager('NIK-ANDA', 'Erik Wijaya');
   ```
   Hasilnya **kode aktivasi 8 huruf** untuk akun Store Manager. Catat.
6. Buka **Project Settings → API Keys** (atau **Data API**), catat **Project URL** dan **anon / publishable key**. Kunci ini memang boleh berada di aplikasi; yang **tidak boleh** dibagikan adalah `service_role` / secret key dan password database.

### 2. Online-kan aplikasi (Vercel)
1. Buka https://vercel.com → masuk dengan GitHub → **Add New → Project** → pilih repo ini.
2. Di **Environment Variables** isi:
   - `VITE_SUPABASE_URL` = Project URL dari langkah 1.6
   - `VITE_SUPABASE_ANON_KEY` = anon / publishable key dari langkah 1.6
3. **Deploy**. Anda mendapat alamat seperti `https://absensi-mitra10.vercel.app`. (Alamat harus **https** agar kamera bisa dipakai.)

Netlify/Cloudflare Pages juga bisa: build command `npm run build`, folder hasil `dist`, isi dua variabel yang sama.

### 3. Mulai pakai
1. Buka alamat aplikasi → **Aktivasi akun** → isi NIK dan kode dari langkah 1.5 → buat kata sandi.
2. **Menu → Karyawan**: tambahkan karyawan beserta **atasan langsungnya**, lalu **Buat kode aktivasi** untuk masing-masing. Karyawan cukup memindai QR aktivasi dengan kamera HP.
3. **Menu → Karyawan** → centang karyawan → **Cetak ID card QR**.
4. **Menu → Tablet pintu → Daftarkan**, lalu pindai QR yang muncul dengan tablet di pintu. Tablet langsung menjadi pemindai.
5. **Menu → Susun jadwal**: isi jadwal bulan depan (pilih shift lalu ketuk sel; “Isi dari pola bulan lalu” untuk mempercepat), **Simpan**, lalu **Terbitkan**.

## Tablet di pintu
- Tablet Android dengan kamera depan, Chrome, selalu dicas dan tersambung Wi-Fi.
- Bila internet putus, scan disimpan di tablet dan dikirim otomatis saat online (jam scan asli tetap dipakai).
- Foto scan disimpan 90 hari (bisa diubah di **Pengaturan**), data absen tetap selamanya.

## Aturan perhitungan
- **Telat**: masuk lebih dari 5 menit (bisa diubah) setelah jam mulai shift.
- **Pulang cepat**: scan pulang sebelum jam selesai shift. Shift malam yang lewat tengah malam dihitung benar.
- **Alpa**: hari kerja yang sudah lewat tanpa absen masuk dan tanpa cuti/sakit/izin yang disetujui.
- Scan yang sama dalam 2 menit dianggap scan ganda dan diabaikan.
- Jam shift awal: Pagi 07–15, Siang 13–21, Malam 21–05 (ubah di **Pengaturan**). Jatah cuti awal 12 hari/tahun per karyawan.

## Untuk pengembang
- `npm install`, salin `.env.example` → `.env`, `npm run dev`.
- Teknologi:
  - **Tampilan**: Preact (dengan lapisan kompatibel React) + Tailwind CSS 4 + DaisyUI 5 (tema `mitra` terang/gelap) + Lucide Icons.
  - **QR**: html5-qrcode untuk memindai lewat kamera, `qrcode` untuk membuat QR karyawan, QR pengajuan, dan QR aktivasi.
  - **Kinerja & HP**: vite-plugin-pwa (bisa dipasang, file aplikasi tersimpan untuk offline), TanStack Query (cache data), Dexie/IndexedDB (antrean scan tablet saat offline).
  - **Fitur pendukung**: FullCalendar (kalender jadwal pribadi), SheetJS (unduh rekap .xlsx: sheet Rekap + Detail harian), Supabase (login, database, foto scan).
  - Halaman berat (jadwal, rekap, approval, tablet, menu HR) dimuat terpisah saat dibuka, jadi pembukaan pertama di HP sekitar 125 KB (gzip).
- Seluruh aturan bisnis ada di `supabase/migrations/` (fungsi RPC + RLS), dijalankan berurutan.
- Foto scan disimpan sebagai JPEG kecil (±8 KB) di tabel `scan_log` dan dihapus otomatis setelah 90 hari.
- Pengujian lokal tanpa Supabase: lihat [`dev/README.md`](dev/README.md).
