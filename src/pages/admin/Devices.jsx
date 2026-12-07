import { useState } from 'preact/hooks';
import { TabletSmartphone, Copy, Power } from 'lucide-preact';
import { supabase, rpc, select } from '../../lib/supabase.js';
import { appUrl } from '../../lib/router.js';
import { fmtDateTime } from '../../lib/fmt.js';
import { Bar, Card, Badge, Spinner, ErrorBox, Empty, useData, toast, Row, Page, Field, Sheet } from '../../components/ui.jsx';
import QR from '../../components/QR.jsx';

export default function Devices() {
  const [name, setName] = useState('Tablet Pintu Karyawan');
  const [token, setToken] = useState(null);
  const [ask, setAsk] = useState(null);
  const [list, err, reload] = useData(['devices'], () => select(supabase.from('kiosk_devices').select('id,name,active,created_at,last_seen').order('created_at')), { refetchInterval: 60_000 });

  const register = async (e) => {
    e.preventDefault();
    try { setToken(await rpc('kiosk_register', { p_name: name })); reload(); } catch (e2) { toast(e2.message, 'bad'); }
  };
  const toggle = async (d) => {
    setAsk(null);
    try { await rpc('kiosk_set_active', { p_id: d.id, p_active: !d.active }); reload(); } catch (e) { toast(e.message, 'bad'); }
  };
  const url = token && appUrl(`/kiosk?setup=${token}`);
  const online = (d) => d.last_seen && Date.now() - Date.parse(d.last_seen) < 3 * 60 * 1000;

  return (
    <>
      <Bar title="Tablet pintu" backTo="/menu" />
      <Page class="max-w-2xl">
        <ErrorBox error={err} onRetry={reload} />
        {!list ? <Spinner /> : (
          <Card>
            {list.length ? list.map((d) => (
              <Row right={<div class="flex items-center gap-1">
                {!d.active ? <Badge kind="badge-neutral">Nonaktif</Badge> : online(d) ? <Badge kind="badge-success">Online</Badge> : <Badge kind="badge-warning">Offline</Badge>}
                <button class="btn btn-ghost btn-xs" onClick={() => (d.active ? setAsk(d) : toggle(d))} aria-label={d.active ? 'Nonaktifkan' : 'Aktifkan'}><Power size={14} /></button>
              </div>}>
                <b>{d.name}</b><div class="text-xs text-base-content/50">Terakhir aktif: {fmtDateTime(d.last_seen)}</div>
              </Row>
            )) : <Empty>Belum ada tablet terdaftar.</Empty>}
          </Card>
        )}
        {token ? (
          <Card class="items-center text-center">
            <b>Tablet terdaftar</b>
            <p class="text-sm text-base-content/60">Di tablet: buka kamera lalu pindai QR ini, atau buka tautan di bawah di Chrome tablet. Tautan ini rahasia, berikan hanya ke tablet.</p>
            <QR value={url} size={220} />
            <p class="break-all text-xs">{url}</p>
            <button class="btn btn-soft btn-sm" onClick={() => { navigator.clipboard && navigator.clipboard.writeText(url); toast('Tautan disalin'); }}><Copy size={16} /> Salin tautan</button>
          </Card>
        ) : (
          <form class="card card-border mb-3 bg-base-100" onSubmit={register}><div class="card-body p-4">
            <b>Daftarkan tablet baru</b>
            <Field label="Nama tablet" id="dname"><input id="dname" class="input w-full" value={name} onInput={(e) => setName(e.target.value)} required /></Field>
            <button class="btn btn-primary"><TabletSmartphone size={18} /> Daftarkan</button>
          </div></form>
        )}
        <Card>
          <b>Tips pemasangan tablet</b>
          <ul class="list-disc space-y-1 pl-5 text-sm text-base-content/70">
            <li>Pasang di dinding dekat pintu karyawan, kamera depan setinggi dada.</li>
            <li>Selalu tersambung charger dan Wi-Fi toko. Bila internet putus, scan disimpan di tablet dan dikirim otomatis saat online lagi.</li>
            <li>Buka tautan di Chrome, lalu menu ⋮ → “Instal aplikasi” / “Tambahkan ke layar utama” agar tampil layar penuh.</li>
            <li>Aktifkan “Sematkan layar” (Screen pinning) Android agar tablet tidak dipakai untuk aplikasi lain.</li>
          </ul>
        </Card>
        {ask && (
          <Sheet title={`Nonaktifkan ${ask.name}?`} onClose={() => setAsk(null)}>
            <p>Tablet ini tidak bisa lagi mencatat absen sampai diaktifkan kembali.</p>
            <div class="modal-action"><button class="btn" onClick={() => setAsk(null)}>Batal</button><button class="btn btn-error" onClick={() => toggle(ask)}>Nonaktifkan</button></div>
          </Sheet>
        )}
      </Page>
    </>
  );
}
