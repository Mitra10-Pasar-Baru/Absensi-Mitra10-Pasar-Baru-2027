import { FileUp, QrCode, Users, BarChart3, UserCog, CalendarRange, Tablet, ScrollText, Settings2, LogOut, ChevronRight, ShieldCheck, FileSpreadsheet, Bell, ClipboardList, UserPlus } from 'lucide-preact';
import { useApp } from '../app.jsx';
import { supabase } from '../lib/supabase.js';
import { stopPushForAccount } from '../lib/push.js';
import { Bar, Avatar, Page } from '../components/ui.jsx';

export default function Menu() {
  const { profile: p } = useApp();
  const lead = p.has_subordinates || p.is_admin;
  const items = p.lp_pintu ? [
    ['#/lp', ShieldCheck, 'Tablet pintu: Scan & Rekap', 'Absen, istirahat, dinas luar, rekap hari ini'],
  ] : [
    ['#/qr', QrCode, 'QR Saya', 'Untuk absen di tablet pintu'],
    ['#/notifikasi', Bell, 'Notifikasi', 'Aktifkan notifikasi di HP ini & pilih jenisnya'],
    (lead || p.role === 'team_leader') && ['#/pendaftaran', UserPlus, 'Pendaftaran karyawan', 'Verifikasi karyawan yang QR-nya belum terdaftar'],
    lead && ['#/laporan-hari-ini', ClipboardList, 'Laporan hari ini', 'Sesuai jadwal, terlambat, belum scan, tukar shift'],
    lead && ['#/tim', Users, 'Kehadiran tim', 'Siapa yang sudah masuk hari ini'],
    lead && ['#/rekap', BarChart3, 'Rekap absensi', 'Rekap bulanan per karyawan'],
    p.can_lp_report && ['#/lp', ShieldCheck, 'Rekap LP-PK', 'Absensi hari ini, kesesuaian jadwal, izin HP, dinas luar'],
    !p.is_admin && p.can_edit_schedule && ['#/admin/jadwal', CalendarRange, 'Susun jadwal tim', 'Isi jadwal anggota tim; diterbitkan Manager/HR'],
    !p.is_admin && p.can_edit_schedule && ['#/jadwal/upload', FileUp, 'Upload jadwal', 'Dibuka H-3 s/d H+3 dari tanggal 1; langsung berlaku'],
  ].filter(Boolean);
  const admin = p.is_admin ? [
    p.can_export && ['#/admin/tarik', FileSpreadsheet, 'Tarik data absensi (Excel)', 'Harian, mingguan, bulanan, periode'],
    ['#/admin/karyawan', UserCog, 'Karyawan', 'Tambah karyawan, atasan, kode aktivasi, QR'],
    ['#/admin/jadwal', CalendarRange, 'Susun jadwal bulanan', 'Isi & terbitkan jadwal'],
    ['#/jadwal/upload', FileUp, 'Upload jadwal', 'Template, upload, mode uji coba'],
    ['#/admin/tablet', Tablet, 'Tablet pintu', 'Daftarkan tablet untuk scan'],
    p.can_audit && ['#/admin/audit', ScrollText, 'Audit log', 'Riwayat semua perubahan'],
    ['#/admin/pengaturan', Settings2, 'Pengaturan', 'Jam shift, toleransi telat'],
  ].filter(Boolean) : [];
  const List = ({ rows, title }) => (
    <ul class="menu mb-3 w-full rounded-box border border-base-300 bg-base-100 p-2">
      {title && <li class="menu-title text-xs">{title}</li>}
      {rows.map(([href, I, t, d]) => (
        <li><a href={href} class="py-2.5">
          <I size={20} class="text-primary" />
          <span class="flex-1"><b class="block font-semibold">{t}</b><span class="text-xs text-base-content/60">{d}</span></span>
          <ChevronRight size={16} class="text-base-content/40" />
        </a></li>
      ))}
    </ul>
  );

  return (
    <>
      <Bar title="Menu" />
      <Page>
        <div class="card card-border mb-3 bg-base-100"><div class="card-body flex-row items-center gap-3 p-4">
          <Avatar name={p.name} size={48} />
          <div>
            <b>{p.name}</b>
            <div class="text-sm text-base-content/60">NIK {p.nik} · {p.role_label}{p.department ? ` · ${p.department}` : ''}</div>
            {p.supervisor && <div class="text-xs text-base-content/60">Atasan: {p.supervisor.name} ({p.supervisor.role_label})</div>}
          </div>
        </div></div>
        <List rows={items} />
        {admin.length > 0 && <List rows={admin} title="PENGELOLA TOKO" />}
        <button class="btn btn-soft w-full" onClick={async () => { await stopPushForAccount(); supabase.auth.signOut(); }}><LogOut size={18} /> Keluar</button>
        <p class="mt-3 text-center text-xs text-base-content/50">Absensi Mitra10 Pasar Baru · versi 0.2 · build {__BUILD__}</p>
        <button class="btn btn-ghost btn-xs mx-auto mt-1 block" onClick={async () => { try { await window.__swReg?.update(); } catch { /* offline */ } location.reload(); }}>Cek pembaruan aplikasi</button>
      </Page>
    </>
  );
}
