import { useEffect, useState } from 'preact/hooks';
import { Bell, BellOff, BellRing, Smartphone, Send } from 'lucide-preact';
import { useApp } from '../app.jsx';
import { rpc, errMsg } from '../lib/supabase.js';
import { pushSupport, currentSub, healPush, enablePush, disablePush, pushRequired } from '../lib/push.js';
import { Bar, Card, Page, Busy, toast, useData, Spinner } from '../components/ui.jsx';

const SNOOZE = 'notif-nanti';

/** Status notifikasi HP ini: { st, sub, refresh } */
function usePushState(heal = false) {
  const [s, set] = useState({ st: pushSupport(), sub: undefined });
  const refresh = async () => set({ st: pushSupport(), sub: await (heal ? healPush() : currentSub()) });
  useEffect(() => { refresh(); }, []);
  return [s, refresh];
}

function Guide({ st }) {
  if (st === 'ios-install') return <p class="text-sm text-base-content/70">Di iPhone: buka di Safari → <b>Bagikan</b> → <b>Tambah ke Layar Utama</b>, lalu buka aplikasi dari ikon itu dan aktifkan notifikasi.</p>;
  if (st === 'unsupported') return <p class="text-sm text-base-content/70">Browser ini belum mendukung notifikasi. Buka aplikasi dengan <b>Google Chrome</b>.</p>;
  if (st === 'denied') return <p class="text-sm text-base-content/70">Notifikasi diblokir. Di Chrome: ketuk ikon <b>gembok/pengaturan</b> di samping alamat → <b>Notifikasi</b> → <b>Izinkan</b>, lalu kembali ke sini.</p>;
  return null;
}

/** Kartu ajakan di Beranda (tampil bila HP ini belum aktif). */
export function NotifCard() {
  const { profile: p } = useApp();
  const [{ st, sub }, refresh] = usePushState(true);
  const [busy, setBusy] = useState(false);
  const [devices, setDevices] = useState(0);
  // Akun ini sudah menerima notifikasi di HP lain (atau di aplikasi lain di HP yang sama): ajakan boleh ditunda.
  useEffect(() => { if (sub === null) rpc('push_status', { p_endpoint: null }).then((d) => setDevices((d && d.devices) || 0)).catch(() => {}); }, [sub]);
  const wajib = pushRequired(p) && !devices;
  const [later, setLater] = useState(() => { try { return Number(localStorage.getItem(SNOOZE)) > Date.now(); } catch { return false; } });
  if (sub === undefined || sub || st === 'unsupported') return null;
  if (!wajib && later) return null;
  const on = async () => {
    setBusy(true);
    try { await enablePush(); await rpc('push_test'); toast('Notifikasi aktif. Notifikasi uji dikirim.', 'success'); }
    catch (e) { toast(errMsg(e), 'error'); }
    setBusy(false); refresh();
  };
  return (
    <div class={`mb-3 flex flex-col gap-2 rounded-box border p-3 ${wajib ? 'border-warning/50 bg-warning/10' : 'border-info/40 bg-info/10'}`}>
      <div class="flex items-start gap-2">
        <BellRing size={20} class={`mt-0.5 shrink-0 ${wajib ? 'text-warning' : 'text-info'}`} />
        <div>
          <b>Aktifkan notifikasi di HP ini</b>
          <div class="text-sm text-base-content/75">{pushRequired(p)
            ? (wajib ? 'Pengajuan anggota tim langsung masuk ke HP Anda walau aplikasi tertutup. Wajib untuk yang menyetujui pengajuan.'
                     : 'Notifikasi akun Anda sudah aktif di perangkat lain. Aktifkan juga di sini bila HP ini yang Anda pakai.')
            : 'Dapat kabar saat pengajuan Anda disetujui atau ditolak, walau aplikasi tertutup.'}</div>
        </div>
      </div>
      {st === 'denied' || st === 'ios-install' ? <Guide st={st} /> : (
        <div class="flex gap-2">
          <button class="btn btn-primary btn-sm flex-1" disabled={busy} onClick={on}><Busy busy={busy}><Bell size={16} /> Aktifkan</Busy></button>
          {!wajib && <button class="btn btn-ghost btn-sm" onClick={() => { try { localStorage.setItem(SNOOZE, String(Date.now() + (pushRequired(p) ? 1 : 7) * 864e5)); } catch { /* abaikan */ } setLater(true); }}>Nanti</button>}
        </div>
      )}
    </div>
  );
}

const PREFS = [
  ['approval', 'Pengajuan perlu persetujuan saya', 'Tukar jadwal, cuti, izin, lembur, pakai HP, dll.', true],
  ['keputusan', 'Keputusan pengajuan saya', 'Disetujui atau ditolak', false],
  ['jadwal_tl', 'Jadwal TL menunggu', 'Pengajuan jadwal Team Leader', true],
  ['reset', 'Reset kata sandi', 'Karyawan lupa kata sandi (Manager on duty & HR)', true],
  ['belum_datang', 'Tim belum datang', 'Anggota tim belum scan masuk setelah shift mulai', true],
  ['ringkasan', 'Laporan ringkasan shift', '30 menit setelah shift mulai: sesuai, terlambat, belum scan, tukar shift', true],
  ['jadwal', 'Jadwal saya diterbitkan', 'Saat jadwal bulan baru berlaku', false],
];

export default function Notif() {
  const { profile: p } = useApp();
  const lead = p.has_subordinates || p.is_admin;
  const [{ st, sub }, refresh] = usePushState();
  const [busy, setBusy] = useState('');
  const [data, , reload] = useData(['push-status', sub && sub.endpoint], () => rpc('push_status', { p_endpoint: sub ? sub.endpoint : null }), { enabled: sub !== undefined });
  const prefs = data ? data.prefs : null;

  const act = async (k, fn) => { setBusy(k); try { await fn(); } catch (e) { toast(errMsg(e), 'error'); } setBusy(''); refresh(); reload && reload(); };
  const on = () => act('on', async () => { await enablePush(); await rpc('push_test'); toast('Notifikasi aktif. Notifikasi uji dikirim.', 'success'); });
  const off = () => act('off', async () => { await disablePush(); toast('Notifikasi HP ini dimatikan.'); });
  const test = () => act('test', async () => { await rpc('push_test'); toast('Notifikasi uji dikirim. Kunci HP untuk melihatnya.', 'success'); });
  const setPref = (k, v) => act('p-' + k, async () => { await rpc('push_set_prefs', { p: { [k]: v } }); });

  const aktif = !!sub && data && data.this_device;
  return (
    <>
      <Bar title="Notifikasi" backTo="#/menu" />
      <Page>
        <Card>
          <div class="flex items-center gap-3">
            <div class={`grid size-11 place-items-center rounded-full ${aktif ? 'bg-success/15 text-success' : 'bg-base-200 text-base-content/50'}`}>{aktif ? <BellRing size={22} /> : <BellOff size={22} />}</div>
            <div class="flex-1">
              <b class="flex items-center gap-1"><Smartphone size={14} /> HP ini</b>
              <div class="text-sm text-base-content/60">{sub === undefined ? 'Memeriksa…' : aktif ? 'Aktif · notifikasi masuk walau aplikasi tertutup' : 'Belum aktif'}</div>
              {data && data.devices > 0 && <div class="text-xs text-base-content/50">{data.devices} perangkat terdaftar untuk akun ini</div>}
            </div>
          </div>
          <Guide st={st} />
          {(st === 'default' || st === 'granted') && (aktif ? (
            <div class="mt-1 flex gap-2">
              <button class="btn btn-primary btn-sm flex-1" disabled={!!busy} onClick={test}><Busy busy={busy === 'test'}><Send size={15} /> Kirim notifikasi uji</Busy></button>
              <button class="btn btn-ghost btn-sm" disabled={!!busy} onClick={off}><Busy busy={busy === 'off'}>Matikan</Busy></button>
            </div>
          ) : (
            <button class="btn btn-primary mt-1" disabled={!!busy} onClick={on}><Busy busy={busy === 'on'}><Bell size={18} /> Aktifkan notifikasi</Busy></button>
          ))}
          {pushRequired(p) && !aktif && <p class="text-xs text-warning">Wajib aktif untuk yang menyetujui pengajuan.</p>}
        </Card>

        <Card>
          <b>Jenis notifikasi</b>
          {!prefs ? <Spinner /> : PREFS.filter(([, , , leadOnly]) => !leadOnly || lead).map(([k, t, d]) => (
            <label class="flex cursor-pointer items-center gap-3 border-t border-base-200 py-2.5 first-of-type:border-0">
              <span class="flex-1"><span class="block text-sm font-semibold">{t}</span><span class="text-xs text-base-content/60">{d}</span></span>
              <input type="checkbox" class="toggle toggle-primary toggle-sm" checked={!!prefs[k]} disabled={busy === 'p-' + k} onChange={(e) => setPref(k, e.currentTarget.checked)} />
            </label>
          ))}
          <p class="text-xs text-base-content/50">Berlaku untuk semua HP yang masuk dengan akun ini.</p>
        </Card>
      </Page>
    </>
  );
}
