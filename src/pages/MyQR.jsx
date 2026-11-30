import { useApp } from '../app.jsx';
import QR from '../components/QR.jsx';
import { Bar, Avatar } from '../components/ui.jsx';

export default function MyQR() {
  const { profile } = useApp();
  return (
    <>
      <Bar title="QR Saya" backTo="/" />
      <div class="pad center">
        <div class="card">
          <Avatar name={profile.name} size={56} />
          <h2 style="margin:8px 0 2px">{profile.name}</h2>
          <div class="muted">NIK {profile.nik} · {profile.role_label}{profile.department ? ` · ${profile.department}` : ''}</div>
          <div style="margin-top:14px"><QR value={profile.qr_token} size={240} /></div>
          <p class="muted">Tunjukkan ke kamera tablet di pintu karyawan.<br />Scan pertama = absen masuk, scan berikutnya = absen pulang.</p>
        </div>
        <p class="muted">Naikkan kecerahan layar agar mudah terbaca. QR ini sama dengan yang tercetak di ID card. Jangan bagikan QR Anda ke orang lain: setiap scan difoto oleh tablet.</p>
      </div>
    </>
  );
}
