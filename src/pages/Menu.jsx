import { useApp } from '../app.jsx';
import { supabase } from '../lib/supabase.js';
import { Bar, Card, Avatar } from '../components/ui.jsx';

export default function Menu() {
  const { profile: p } = useApp();
  const lead = p.has_subordinates || p.is_admin;
  const items = [
    ['#/qr', 'QR Saya', 'Untuk absen di tablet pintu'],
    lead && ['#/tim', 'Kehadiran tim', 'Siapa yang sudah masuk hari ini'],
    lead && ['#/rekap', 'Rekap absensi', 'Rekap bulanan & unduh Excel'],
  ].filter(Boolean);
  const admin = p.is_admin ? [
    ['#/admin/karyawan', 'Karyawan', 'Tambah karyawan, atasan, kode aktivasi, QR'],
    ['#/admin/jadwal', 'Susun jadwal bulanan', 'Isi & terbitkan jadwal'],
    ['#/admin/tablet', 'Tablet pintu', 'Daftarkan tablet untuk scan'],
    ['#/admin/audit', 'Audit log', 'Riwayat semua perubahan'],
    ['#/admin/pengaturan', 'Pengaturan', 'Jam shift, toleransi telat'],
  ] : [];
  const Item = ([href, t, d]) => <a class="item" href={href}><span><b>{t}</b><div class="muted xs">{d}</div></span><span class="muted">›</span></a>;

  return (
    <>
      <Bar title="Menu" />
      <div class="pad">
        <Card>
          <div class="row"><Avatar name={p.name} size={48} /><div><b>{p.name}</b><div class="muted">NIK {p.nik} · {p.role_label}{p.department ? ` · ${p.department}` : ''}</div>
            {p.supervisor && <div class="muted xs">Atasan: {p.supervisor.name} ({p.supervisor.role_label})</div>}</div></div>
        </Card>
        <Card><div class="list">{items.map(Item)}</div></Card>
        {admin.length > 0 && <Card><b class="muted xs">HR & STORE MANAGER</b><div class="list">{admin.map(Item)}</div></Card>}
        <button class="btn ghost" onClick={() => supabase.auth.signOut()}>Keluar</button>
        <p class="muted xs center">Absensi Mitra10 Pasar Baru · versi 0.1 (MVP)</p>
      </div>
    </>
  );
}
