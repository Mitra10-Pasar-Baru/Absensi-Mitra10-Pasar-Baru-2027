import { useEffect, useRef, useState } from 'preact/hooks';
import { supabase } from '../lib/supabase.js';
import { fmtTime, fmtDateLong, initials } from '../lib/fmt.js';
import * as queue from '../lib/queue.js';
import Scanner, { snapshot } from '../components/Scanner.jsx';

const TOKEN_KEY = 'kioskToken';
const getToken = () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } };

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
    <>
      <div class="clock">{now.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false })}</div>
      <div class="muted">{fmtDateLong(now)}</div>
    </>
  );
}

function Result({ r }) {
  if (!r) return <div class="kres idle"><div class="muted">Tunjukkan QR Anda (di HP atau ID card) ke kamera.</div></div>;
  if (r.status === 'ok') {
    const late = r.kind === 'masuk' && r.late_minutes > 0;
    const early = r.kind === 'pulang' && r.early_minutes > 0;
    return (
      <div class={`kres ${late || early ? 'warn' : 'ok'}`}>
        <div class="row">
          {r.photo ? <img class="kphoto" src={r.photo} alt="" /> : <div class="avatar" style="width:64px;height:64px;font-size:22px">{initials(r.name)}</div>}
          <div>
            <div class="kkind">{r.kind === 'masuk' ? 'ABSEN MASUK' : 'ABSEN PULANG'}</div>
            <div class="kname">{r.name}</div>
            <div>{fmtTime(r.time)} · {late ? `Telat ${r.late_minutes} menit` : early ? `Pulang ${r.early_minutes} menit lebih awal` : r.shift ? 'Tepat waktu' : 'Tidak ada jadwal hari ini'}</div>
            {r.shift && <div class="muted">Shift {r.shift} {fmtTime(r.shift_start)}–{fmtTime(r.shift_end)}</div>}
          </div>
        </div>
      </div>
    );
  }
  if (r.status === 'duplikat') return <div class="kres ok"><div class="kname">{r.name}</div><div>Sudah tercatat {r.kind} pukul {fmtTime(r.time)}.</div></div>;
  if (r.status === 'offline') return <div class="kres warn"><div class="kkind">TERSIMPAN (OFFLINE)</div><div>Absen pukul {fmtTime(r.time)} disimpan di tablet dan akan dikirim otomatis saat internet kembali.</div></div>;
  return (
    <div class="kres bad">
      <div class="kkind">{r.status === 'nonaktif' ? 'KARYAWAN NONAKTIF' : r.status === 'error' ? 'GAGAL' : 'QR TIDAK DIKENAL'}</div>
      <div>{r.message || 'Hubungi HR. Percobaan ini dicatat beserta foto.'}</div>
    </div>
  );
}

export default function Kiosk({ query }) {
  const [token, setToken] = useState(getToken());
  const [device, setDevice] = useState(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [result, setResult] = useState(null);
  const [queued, setQueued] = useState(queue.load().length);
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
      if (!queue.load().length) return;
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
        setQueued(queue.push(item)); setOnline(false); beep(true);
        show({ status: 'offline', time: item.at });
      } else {
        beep(false);
        show({ status: 'error', message: /TABLET_TIDAK_TERDAFTAR/.test(e.message) ? 'Tablet ini belum/tidak lagi terdaftar. Hubungi HR.' : e.message });
      }
    }
    busy.current = false;
  };

  const unregister = () => {
    if (!confirm('Hapus pendaftaran tablet ini? Tablet perlu didaftarkan ulang oleh HR.')) return;
    try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
    setToken(null); setDevice(null);
  };

  if (!token || (device && device.invalid)) {
    return (
      <div class="wrap narrow pad">
        <h1>Tablet belum terdaftar</h1>
        <p>Halaman ini untuk tablet di pintu karyawan. HR atau Store Manager mendaftarkan tablet lewat <b>Menu → Tablet pintu</b>, lalu memindai QR pendaftaran dengan tablet ini.</p>
        {device && device.invalid && <p class="errtext">Pendaftaran tablet ini sudah dinonaktifkan.</p>}
        <a class="btn ghost" href="#/login">Ke halaman masuk</a>
      </div>
    );
  }

  return (
    <div class="kiosk">
      <div class="kcam">
        <Scanner camera="user" onScan={onScan} hint="Arahkan QR ke kamera" height="min(70vh, 460px)" />
      </div>
      <div class="kside">
        <div class="muted">{device ? device.name : 'Tablet'} · Mitra10 Pasar Baru</div>
        <Clock />
        <Result r={result} />
        <div class="muted xs kstatus">
          <span class={`pill ${online ? 'p-ok' : 'p-bad'}`}>{online ? 'Online' : 'Offline'}</span>
          {queued > 0 && <span class="pill p-warn">{queued} scan menunggu dikirim</span>}
          <span>Foto diambil otomatis setiap scan</span>
          <button class="link xs" onClick={unregister}>Pengaturan tablet</button>
        </div>
      </div>
    </div>
  );
}
