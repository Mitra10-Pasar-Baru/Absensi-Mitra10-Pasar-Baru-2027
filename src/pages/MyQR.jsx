import { Sun } from 'lucide-preact';
import { useApp } from '../app.jsx';
import QR from '../components/QR.jsx';
import { Bar, Avatar, Page } from '../components/ui.jsx';

export default function MyQR() {
  const { profile } = useApp();
  return (
    <>
      <Bar title="QR Saya" backTo="/" />
      <Page class="text-center">
        <div class="card card-border bg-base-100">
          <div class="card-body items-center p-5">
            <Avatar name={profile.name} size={56} />
            <h2 class="mt-1 text-lg font-bold">{profile.name}</h2>
            <div class="text-sm text-base-content/60">NIK {profile.nik} · {profile.role_label}{profile.department ? ` · ${profile.department}` : ''}</div>
            <div class="mt-3"><QR value={profile.qr_token} size={240} /></div>
            <p class="text-sm text-base-content/60">Tunjukkan ke kamera tablet di pintu karyawan.<br />Scan pertama = absen masuk, scan berikutnya = absen pulang.</p>
          </div>
        </div>
        <div role="alert" class="alert alert-soft mt-3 text-left text-sm">
          <Sun size={18} />
          <span>Naikkan kecerahan layar agar mudah terbaca. QR ini sama dengan yang tercetak di ID card. Jangan bagikan QR Anda: setiap scan difoto oleh tablet.</span>
        </div>
      </Page>
    </>
  );
}
