import { useState } from 'preact/hooks';
import { supabase, rpc, select } from '../../lib/supabase.js';
import { appUrl } from '../../lib/router.js';
import { fmtDateTime } from '../../lib/fmt.js';
import { Bar, Card, Pill, Spinner, ErrorBox, Empty, useLoad, toast } from '../../components/ui.jsx';
import QR from '../../components/QR.jsx';

export default function Devices() {
  const [name, setName] = useState('Tablet Pintu Karyawan');
  const [token, setToken] = useState(null);
  const [list, err, reload] = useLoad(() => select(supabase.from('kiosk_devices').select('id,name,active,created_at,last_seen').order('created_at')));

  const register = async (e) => {
    e.preventDefault();
    try { setToken(await rpc('kiosk_register', { p_name: name })); reload(); } catch (e2) { toast(e2.message, 'bad'); }
  };
  const toggle = async (d) => {
    if (d.active && !confirm(`Nonaktifkan ${d.name}? Tablet ini tidak bisa lagi mencatat absen.`)) return;
    try { await rpc('kiosk_set_active', { p_id: d.id, p_active: !d.active }); reload(); } catch (e) { toast(e.message, 'bad'); }
  };
  const url = token && appUrl(`/kiosk?setup=${token}`);
  const online = (d) => d.last_seen && Date.now() - Date.parse(d.last_seen) < 3 * 60 * 1000;

  return (
    <>
      <Bar title="Tablet pintu" backTo="/menu" />
      <div class="pad narrowform">
        <ErrorBox error={err} onRetry={reload} />
        {!list ? <Spinner /> : (
          <Card>
            {list.length ? (
              <div class="list">
                {list.map((d) => (
                  <div class="item">
                    <span><b>{d.name}</b><div class="muted xs">Terakhir aktif: {fmtDateTime(d.last_seen)}</div></span>
                    <span>{!d.active ? <Pill kind="p-muted">Nonaktif</Pill> : online(d) ? <Pill kind="p-ok">Online</Pill> : <Pill kind="p-warn">Offline</Pill>}
                      {' '}<button class="link" onClick={() => toggle(d)}>{d.active ? 'Nonaktifkan' : 'Aktifkan'}</button></span>
                  </div>
                ))}
              </div>
            ) : <Empty>Belum ada tablet terdaftar.</Empty>}
          </Card>
        )}
        {token ? (
          <Card class="center">
            <b>Tablet terdaftar</b>
            <p class="muted">Di tablet: buka kamera lalu pindai QR ini, atau buka tautan di bawah di browser tablet (Chrome). Tautan ini rahasia, berikan hanya ke tablet.</p>
            <QR value={url} size={220} />
            <p class="xs break">{url}</p>
            <button class="btn ghost" onClick={() => { navigator.clipboard && navigator.clipboard.writeText(url); toast('Tautan disalin'); }}>Salin tautan</button>
          </Card>
        ) : (
          <form class="card" onSubmit={register}>
            <b>Daftarkan tablet baru</b>
            <label for="dname">Nama tablet</label>
            <input id="dname" value={name} onInput={(e) => setName(e.target.value)} required />
            <button class="btn">Daftarkan</button>
          </form>
        )}
        <Card>
          <b>Tips pemasangan tablet</b>
          <ul class="muted tight">
            <li>Pasang di dinding dekat pintu karyawan, kamera depan setinggi dada.</li>
            <li>Selalu tersambung charger dan Wi-Fi toko. Bila internet putus, scan disimpan di tablet dan dikirim otomatis saat online lagi.</li>
            <li>Buka tautan di Chrome, lalu menu ⋮ → “Tambahkan ke layar utama” agar tampil layar penuh.</li>
            <li>Aktifkan “Sematkan layar” (Screen pinning) Android agar tablet tidak dipakai untuk aplikasi lain.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
