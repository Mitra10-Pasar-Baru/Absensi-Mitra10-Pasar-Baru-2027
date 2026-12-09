-- =====================================================================
-- Jenis pengajuan baru (permintaan Erik, 9 Des 2026)
--   pakai_hp   : izin memakai HP saat jam kerja (jam mulai–selesai)
--   dinas_luar : izin keluar area kerja lalu kembali (jam keluar–kembali)
-- Dipisah dari 0008 karena nilai enum baru baru bisa dipakai setelah
-- transaksi ini selesai. Aman dijalankan ulang.
-- =====================================================================
alter type req_type add value if not exists 'pakai_hp';
alter type req_type add value if not exists 'dinas_luar';
