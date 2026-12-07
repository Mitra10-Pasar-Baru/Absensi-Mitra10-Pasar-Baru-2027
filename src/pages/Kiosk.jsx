import { useEffect, useRef, useState } from 'preact/hooks';
import { LogIn, LogOut, Wifi, WifiOff, CloudUpload, Camera, Settings2, XOctagon, CheckCircle2 } from 'lucide-preact';
import { supabase, DEMO } from '../lib/supabase.js';
import { fmtTime, fmtDateLong, initials } from '../lib/fmt.js';
import * as queue from '../lib/queue.js';
import Scanner, { snapshot } from '../components/Scanner.jsx';
import { Sheet } from '../components/ui.jsx';

const TOKEN_KEY = 'kioskToken';
const DEMO_TOKEN = DEMO ? 'DEMO-KIOSK' : null; // mode demo: tablet contoh sudah terdaftar
const getToken = () => { try { return localStorage.getItem(TOKEN_KEY) || DEMO_TOKEN; } catch { return DEMO_TOKEN; } };
const isNetwork = (err) => !navigator.onLine || /fetch|network|load failed|timeout/i.test((err && err.message) || '');

async function callScan(token, item) {
  const { data, error } = await supabase.rpc('kiosk_scan', { p_token: token, p_qr: item.qr, p_at: item.at, p_photo: item.photo });
  if (error) { const e = new Error(error.message); e.network = isNetwork(error); throw e; }
  return data;
}

let audioCtx;
function beep(ok) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const tones = ok ? [[880, 0, 0.12]] : [[300, 0, 0.15], [300, 0.22, 0.15]];
    tones.forEach(([f, t, d]) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = f; o.connect(g); g.connect(audioCtx.destination);
      g.gain.setValueAtTime(0.2, audioCtx.currentTime + t);
      o.start(audioCtx.currentTime + t); o.stop(audioCtx.currentTime + t + d);
    });
  } catch { /* tanpa suara */ }
}

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const h = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(h); }, []);
  return (
    <div>
      <div class="font-mono text-6xl font-extrabold tabular-nums leading-none lg:text-7xl">{now.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false })}</div>
      <div class="mt-1 text-base-content/60">{fmtDateLong(now)}</div>
    </div>
  );
}

function Result({ r }) {
  const box = 'rounded-box p-5 text-lg min-h-36';
  if (!r) return <div class={`${box} flex items-center gap-3 border border-base-300 bg-base-100 text-base-content/60`}><Camera size={28} /> Tunjukkan QR Anda (di HP atau ID card) ke kamera.</div>;
  if (r.status === 'ok') {
    const late = r.kind === 'masuk' && r.late_minutes > 0;
    const early = r.kind === 'pulang' && r.early_minutes > 0;
    const Icon = r.kind === 'masuk' ? LogIn : LogOut;
    return (
      <div class={`${box} ${late || early ? 'bg-warning/20' : 'bg-success/15'}`}>
        <div class="flex items-center gap-4">
          {r.photo ? <img class="h-24 w-24 -scale-x-100 rounded-box object-cover" src={r.photo} alt="" />
            : <div class="avatar avatar-placeholder"><div class="w-20 rounded-full bg-primary/15 text-primary"><span class="text-2xl font-bold">{initials(r.name)}</span></div></div>}
          <div>
            <div class={`flex items-center gap-1 text-sm font-extrabold tracking-wider ${late || early ? 'text-warning' : 'text-success'}`}><Icon size={16} /> {r.kind === 'masuk' ? 'ABSEN MASUK' : 'ABSEN PULANG'}</div>
            <div class="text-3xl font-extrabold">{r.name}</div>
            <div>{fmtTime(r.time)} · {late ? `Telat ${r.late_minutes} menit` : early ? `Pulang ${r.early_minutes} menit lebih awal` : r.shift ? 'Tepat waktu' : 'Tidak ada jadwal hari ini'}</div>
            {r.shift && <div class="text-sm text-base-content/60">Shift {r.shift} {fmtTime(r.shift_start)}–{fmtTime(r.shift_end)}</div>}
          </div>
        </div>
      </div>
    );
  }
  if (r.status === 'duplikat') return <div class={`${box} bg-success/15`}><div class="flex items-center gap-2 text-2xl font-bold"><CheckCircle2 class="text-success" /> {r.name}</div><div>Sudah tercatat {r.kind} pukul {fmtTime(r.time)}.</div></div>;
  if (r.status === 'offline') return <div class={`${box} bg-warning/20`}><div class="flex items-center gap-1 text-sm font-extrabold tracking-wider text-warning"><CloudUpload size={16} /> TERSIMPAN (OFFLINE)</div><div>Absen pukul {fmtTime(r.time)} disimpan di tablet dan dikirim otomatis saat internet kembali.</div></div>;
  return (
    <div class={`${box} bg-error/15 text-error`}>
      <div class="flex items-center gap-1 text-sm font-extrabold tracking-wider"><XOctagon size={16} /> {r.status === 'nonaktif' ? 'KARYAWAN NONAKTIF' : r.status === 'error' ? 'GAGAL' : 'QR TIDAK DIKENAL'}</div>
      <div>{r.message || 'Hubungi HR. Percobaan ini dicatat beserta foto.'}</div>
    </div>
  );
}

export default function Kiosk({ query }) {
  const [token, setToken] = useState(getToken());
  const [device, setDevice] = useState(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [result, setResult] = useState(null);
  const [queued, setQueued] = useState(0);
  const [ask, setAsk] = useState(false);
  const last = useRef({ text: '', t: 0 });
  const busy = useRef(false);
  const clearT = useRef();

  // Pendaftaran: #/kiosk?setup=TOKEN dari menu HR → Tablet pintu
  useEffect(() => {
    if (query.setup) {
      try { localStorage.setItem(TOKEN_KEY, query.setup); } catch { /* ignore */ }
      setToken(query.setup);
      history.replaceState(null, '', '#/kiosk');
    }
  }, [query.setup]);

  useEffect(() => {
    if (!token) return;
    const ping = async () => {
      const { data, error } = await supabase.rpc('kiosk_ping', { p_token: token });
      if (error) {
        if (/TABLET_TIDAK_TERDAFTAR/.test(error.message)) setDevice({ invalid: true });
        setOnline(false);
      } else { setDevice(data); setOnline(true); }
    };
    const flush = async () => {
      if (!(await queue.count())) { setQueued(0); return; }
      const { left } = await queue.flush((it) => callScan(token, it));
      setQueued(left);
    };
    ping(); flush();
    const h1 = setInterval(ping, 60000), h2 = setInterval(flush, 20000);
    const on = () => { setOnline(true); flush(); }, off = () => setOnline(false);
    addEventListener('online', on); addEventListener('offline', off);
    let lock;
    const wake = () => navigator.wakeLock && navigator.wakeLock.request('screen').then((l) => { lock = l; }).catch(() => {});
    wake(); document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(h1); clearInterval(h2); removeEventListener('online', on); removeEventListener('offline', off); document.removeEventListener('visibilitychange', wake); lock && lock.release(); };
  }, [token]);

  const show = (r) => { setResult(r); clearTimeout(clearT.current); clearT.current = setTimeout(() => setResult(null), 5000); };

  const onScan = async (text, video) => {
    const now = Date.now();
    if (busy.current || (text === last.current.text && now - last.current.t < 8000)) return;
    last.current = { text, t: now };
    busy.current = true;
    const item = { qr: text, at: new Date().toISOString(), photo: snapshot(video) };
    try {
      const r = await callScan(token, item);
      beep(r.status === 'ok' || r.status === 'duplikat');
      show({ ...r, photo: item.photo });
      setOnline(true);
    } catch (e) {
      if (e.network) {
        setQueued(await queue.push(item)); setOnline(false); beep(true);
        show({ status: 'offline', time: item.at });
      } else {
        beep(false);
        show({ status: 'error', message: /TABLET_TIDAK_TERDAFTAR/.test(e.message) ? 'Tablet ini belum/tidak lagi terdaftar. Hubungi HR.' : e.message });
      }
    }
    busy.current = false;
  };

  const unregister = () => {
    try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
    setAsk(false); setToken(null); setDevice(null);
  };

  if (!token || (device && device.invalid)) {
    return (
      <div class="mx-auto max-w-md p-6">
        <h1 class="mb-2 text-xl font-bold">Tablet belum terdaftar</h1>
        <p>Halaman ini untuk tablet di pintu karyawan. HR atau Store Manager mendaftarkan tablet lewat <b>Menu → Tablet pintu</b>, lalu memindai QR pendaftaran dengan tablet ini.</p>
        {device && device.invalid && <div role="alert" class="alert alert-error alert-soft mt-3">Pendaftaran tablet ini sudah dinonaktifkan.</div>}
        <a class="btn btn-soft mt-4 w-full" href="#/login">Ke halaman masuk</a>
      </div>
    );
  }

  return (
    <div class="mx-auto grid min-h-screen max-w-6xl items-center gap-5 p-3 md:grid-cols-[1.1fr_1fr] md:p-5">
      <Scanner camera="user" onScan={onScan} hint="Arahkan QR ke kamera" height="min(70vh, 460px)" />
      <div class="flex flex-col gap-3">
        <div class="text-sm text-base-content/60">{device ? device.name : 'Tablet'} · Mitra10 Pasar Baru</div>
        <Clock />
        <Result r={result} />
        <div class="flex flex-wrap items-center gap-2 text-xs text-base-content/60">
          <span class={`badge badge-sm ${online ? 'badge-success' : 'badge-error'}`}>{online ? <Wifi size={12} /> : <WifiOff size={12} />} {online ? 'Online' : 'Offline'}</span>
          {queued > 0 && <span class="badge badge-sm badge-warning"><CloudUpload size={12} /> {queued} scan menunggu dikirim</span>}
          <span>Foto diambil otomatis setiap scan</span>
          <button class="btn btn-ghost btn-xs" onClick={() => setAsk(true)}><Settings2 size={12} /> Pengaturan tablet</button>
        </div>
      </div>
      {ask && (
        <Sheet title="Hapus pendaftaran tablet?" onClose={() => setAsk(false)}>
          <p>Tablet perlu didaftarkan ulang oleh HR sebelum bisa mencatat absen lagi.</p>
          <div class="modal-action"><button class="btn" onClick={() => setAsk(false)}>Batal</button><button class="btn btn-error" onClick={unregister}>Hapus</button></div>
        </Sheet>
      )}
    </div>
  );
}
