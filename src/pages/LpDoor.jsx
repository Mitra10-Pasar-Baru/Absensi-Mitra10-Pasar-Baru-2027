import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useQueryClient } from '@tanstack/react-query';
import { QrCode, Clock3, Coffee, DoorOpen, Menu as IMenu, Wifi, WifiOff, ClipboardCheck, CalendarCheck, Smartphone, CloudUpload, Moon, Leaf, Volume2, VolumeX, AlarmClock } from 'lucide-preact';
import { unlock, isUnlocked, announce, announceAlert, stopAll, breakOverText, pulangAlertText } from '../lib/announce.js';
import { useApp } from '../app.jsx';
import { supabase, rpc } from '../lib/supabase.js';
import { makeQueue } from '../lib/queue.js';
import { buildState, decide, sha256 } from '../lib/doorLocal.js';
import { fmtTime, fmtDateLong, hhmm, initials } from '../lib/fmt.js';
import { ErrorBox, Spinner, useData } from '../components/ui.jsx';
import Scanner, { snapshot } from '../components/Scanner.jsx';
import QR from '../components/QR.jsx';
import { Kesesuaian, Izin, ST, shiftText } from './LpPintu.jsx';

// Tablet pintu karyawan untuk akun LP-PK (desain "A revisi", landscape):
// kiri kamera + jenis scan (Absen / Istirahat / Dinas Luar) + hasil scan + scan terakhir,
// kanan rekap hari ini: Absensi (3 angka + daftar istirahat & keluar), Kesesuaian jadwal, Izin HP, Dinas luar.
// Versi gabungan: hasil scan diputuskan instan dari data hari ini (lp_snapshot) yang disimpan di tablet,
// lalu scan dikirim berurutan di latar belakang (lp_scan_at) dengan jam asli dan ID unik.

const doorQueue = makeQueue('absensi-lp-pintu');
const SNAP_KEY = 'lp-snapshot';
const isNetwork = (err) => !navigator.onLine || /fetch|network|load failed|timeout|koneksi/i.test((err && err.message) || '');
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
async function sendScan(it) {
  const { data, error } = await supabase.rpc('lp_scan_at', { p_qr: it.qr, p_mode: it.mode, p_photo: it.photo, p_at: it.at, p_client_id: it.cid });
  if (error) { const e = new Error(error.message); e.network = isNetwork(error); throw e; }
  return data;
}

let audioCtx;
function beep(ok) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    (ok ? [[880, 0, 0.12]] : [[300, 0, 0.15], [300, 0.22, 0.15]]).forEach(([fq, t, d]) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = fq; o.connect(g); g.connect(audioCtx.destination);
      g.gain.setValueAtTime(0.2, audioCtx.currentTime + t);
      o.start(audioCtx.currentTime + t); o.stop(audioCtx.currentTime + t + d);
    });
  } catch { /* tanpa suara */ }
}

const MODES = [
  ['absen', 'Absen', 'masuk / pulang', Clock3],
  ['istirahat', 'Istirahat', 'keluar / kembali', Coffee],
  ['dinas_luar', 'Dinas Luar', 'keluar / kembali', DoorOpen],
];
const MODE_LABEL = { absen: 'Absen', istirahat: 'Istirahat', dinas_luar: 'Dinas Luar' };

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const h = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(h); }, []);
  return (
    <div class="shrink-0 text-right leading-tight">
      <b class="font-mono text-xl tabular-nums sm:text-2xl pendek:text-xl">{now.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false })}</b>
      <div class="hidden text-xs opacity-85 sm:block pendek:hidden">{fmtDateLong(now)}</div>
    </div>
  );
}

// Teks & warna kartu hasil scan
function verdictOf(r) {
  if (!r) return null;
  const t = fmtTime(r.time);
  if (r.status === 'error') return ['bad', 'GAGAL', r.message];
  if (r.status === 'tidak_dikenal') return ['bad', null, null];
  if (r.status === 'nonaktif') return ['bad', 'KARYAWAN NONAKTIF', r.name || ''];
  if (r.status === 'duplikat') return ['muted', 'SUDAH TERCATAT', 'Scan yang sama baru saja tercatat.'];
  const k = r.kind;
  if (k === 'masuk') return r.late_minutes > 0 ? ['warn', `MASUK ${t}`, `Terlambat ${r.late_minutes} menit`] : ['ok', `MASUK ${t}`, r.shift ? 'Tepat waktu' : 'Tidak ada jadwal hari ini'];
  if (k === 'pulang' && r.pulang_ok === false) return ['warn', `PULANG ${t} · BELUM DISETUJUI`, 'Jam pulang tetap tercatat. Atasan mendapat notifikasi.'];
  if (k === 'pulang') return r.early_minutes > 0 ? ['warn', `PULANG ${t}`, `Pulang ${r.early_minutes} menit lebih awal`] : ['ok', `PULANG ${t}`, 'Absen pulang tercatat'];
  if (k === 'istirahat_keluar') return ['ok', `ISTIRAHAT ${t}`, 'Keluar istirahat tercatat'];
  if (k === 'istirahat_kembali') return r.verdict === 'lewat_batas' ? ['bad', `KEMBALI ${t}`, `Istirahat ${r.minutes} menit, lewat batas`] : ['ok', `KEMBALI ${t}`, `Istirahat ${r.minutes} menit`];
  if (k === 'dinas_keluar') {
    if (r.verdict === 'tanpa_izin') return ['bad', 'TIDAK ADA IZIN', 'Belum ada pengajuan dinas luar hari ini. Keluar tetap dicatat.'];
    if (r.verdict === 'menunggu_approval') return ['bad', 'IZIN BELUM DISETUJUI', `Menunggu persetujuan ${(r.request && r.request.approver) || 'atasan'}. Keluar tetap dicatat.`];
    return ['ok', `KELUAR ${t}`, 'Dinas luar disetujui'];
  }
  if (k === 'dinas_kembali') {
    if (r.verdict === 'lewat_izin') return ['bad', `KEMBALI ${t}`, `Lewat jam izin (s.d. ${hhmm(r.request && r.request.end)})`];
    if (r.verdict === 'tanpa_izin') return ['bad', `KEMBALI ${t}`, 'Dinas luar tanpa izin disetujui'];
    return ['ok', `KEMBALI ${t}`, `Dinas luar ${r.minutes} menit, sesuai izin`];
  }
  return ['muted', '', ''];
}
const TONE = {
  ok: ['border-success', 'bg-success text-success-content', 'bg-success/15 text-success'],
  warn: ['border-warning', 'bg-warning text-warning-content', 'bg-warning/20 text-warning'],
  bad: ['border-error', 'bg-error text-error-content', 'bg-error/15 text-error'],
  muted: ['border-base-300', 'bg-base-300', 'bg-base-200 text-base-content/70'],
};

function izinText(list, type) {
  const xs = (list || []).filter((x) => x.type === type);
  if (!xs.length) return 'Tidak ada';
  const ok = xs.find((x) => x.status === 'approved');
  if (ok) return `${hhmm(ok.start)} → ${hhmm(ok.end)}`;
  return 'Menunggu approval';
}

// QR tidak dikenal: tampilkan QR form daftar (NIK terisi otomatis bila isi QR berupa NIK).
const NIKISH = /^[A-Za-z0-9._-]{3,30}$/;
const DAFTAR_URL = 'https://bit.ly/daftar-absensi-psb';
// Ringkas di kartu hasil; QR besar tampil di panel DaftarBesar.
function DaftarQR({ qr }) {
  const nik = qr && NIKISH.test(qr.trim()) && !/^M10-/i.test(qr.trim()) ? qr.trim() : null;
  return (
    <div class="mt-2 rounded-xl bg-base-200/70 p-2 text-[13px] leading-snug">
      <b>Belum terdaftar.</b> Scan QR besar di layar dengan kamera HP untuk isi data diri{nik ? <>, NIK <b>{nik}</b></> : ''}.
      <div class="text-[11px] text-base-content/60">Jam scan ini tetap tersimpan.</div>
    </div>
  );
}

// Panel besar QR pendaftaran: link pendek (QR jarang, mudah terbaca kamera HP dari layar tablet).
function DaftarBesar({ qr, onClose }) {
  const nik = qr && NIKISH.test(qr.trim()) && !/^M10-/i.test(qr.trim()) ? qr.trim() : null;
  const [left, setLeft] = useState(60);
  useEffect(() => { setLeft(60); }, [qr]);
  useEffect(() => { const h = setInterval(() => setLeft((x) => { if (x <= 1) { onClose(); return 0; } return x - 1; }), 1000); return () => clearInterval(h); }, [onClose]);
  return (
    <div class="fixed inset-y-0 right-0 z-[150] flex w-[66%] items-center justify-center bg-slate-900/45 p-3 pendek:p-2" role="dialog" aria-label="Daftar karyawan baru">
      <div class="flex w-full max-w-[600px] items-center gap-5 rounded-3xl bg-base-100 p-5 shadow-2xl pendek:gap-4 pendek:p-4">
        <div class="shrink-0 rounded-2xl bg-white p-3"><QR value={DAFTAR_URL} size={250} margin={2} bare /></div>
        <div class="min-w-0 flex-1">
          <b class="block text-2xl leading-tight text-error">QR belum terdaftar</b>
          <ol class="mt-3 list-decimal space-y-1.5 pl-5 text-[15px] leading-snug">
            <li>Buka <b>kamera HP</b>, arahkan ke QR ini.</li>
            <li>Isi data diri{nik ? <>. NIK: <b class="whitespace-nowrap">{nik}</b></> : ''}.</li>
            <li>Tunggu disetujui atasan / HR, lalu scan lagi.</li>
          </ol>
          <div class="mt-3 text-sm">Atau ketik di HP: <b class="whitespace-nowrap text-primary">bit.ly/daftar-absensi-psb</b></div>
          <div class="mt-1 text-[12px] text-base-content/60">Jam scan ini tetap tersimpan.</div>
          <button class="btn btn-sm mt-3" onClick={onClose}>Tutup ({left})</button>
        </div>
      </div>
    </div>
  );
}

function ResultCard({ r }) {
  if (!r) {
    return (
      <div class="flex h-11 shrink-0 items-center gap-2 rounded-xl border border-dashed border-base-300 bg-base-100 px-3 text-xs text-base-content/60 pendek:hidden">
        <QrCode size={16} class="shrink-0" /><span class="truncate">Pilih jenis scan, lalu tunjukkan QR (HP / ID card) ke kamera</span>
      </div>
    );
  }
  const [tone, big, sub] = verdictOf(r);
  const [border, badge, soft] = TONE[tone];
  const person = r.name && r.status !== 'tidak_dikenal';
  return (
    <div class={`rounded-2xl border-2 bg-base-100 p-4 pendek:p-2.5 ${border}`}>
      <div class="flex items-center gap-3">
        {r.photo ? <img class="h-14 w-14 shrink-0 -scale-x-100 rounded-full object-cover" src={r.photo} alt="" />
          : <div class={`flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-lg font-extrabold ${soft}`}>{person ? initials(r.name) : '?'}</div>}
        <div class="min-w-0 flex-1">
          <b class="block truncate text-xl">{person ? r.name : r.status === 'tidak_dikenal' ? 'QR belum terdaftar' : 'Tidak dikenal'}</b>
          {person && <div class="truncate text-sm text-base-content/60">{r.nik || ''}{r.department ? ` · ${r.department}` : ''}{r.shift ? ` · ${r.shift} ${fmtTime(r.shift_start)}–${fmtTime(r.shift_end)}` : ''}</div>}
        </div>
        {big && <span class={`shrink-0 rounded-xl px-3 py-2 text-base font-extrabold ${badge}`}>{big}</span>}
      </div>
      {r.status === 'tidak_dikenal' && <DaftarQR qr={r.qr} />}
      {sub && <div class={`mt-2 text-sm font-semibold ${tone === 'bad' ? 'text-error' : tone === 'warn' ? 'text-warning' : 'text-base-content/70'}`}>{sub}</div>}
      {r.status === 'ok' && (
        <div class="mt-2 grid grid-cols-3 gap-2 text-sm">
          <div class="rounded-lg bg-base-200/70 px-2 py-1.5"><span class="text-xs text-base-content/60">Absen</span><div class="font-bold">{r.check_in ? `Masuk ${fmtTime(r.check_in)}` : 'Belum absen'}</div></div>
          <div class="rounded-lg bg-base-200/70 px-2 py-1.5"><span class="text-xs text-base-content/60">Dinas luar</span><div class="font-bold">{izinText(r.izin, 'dinas_luar')}</div></div>
          <div class="rounded-lg bg-base-200/70 px-2 py-1.5"><span class="text-xs text-base-content/60">Izin HP</span><div class="font-bold">{izinText(r.izin, 'pakai_hp')}</div></div>
        </div>
      )}
      {r.request && r.request.status === 'approved' && r.mode === 'dinas_luar' && (
        <div class="mt-2 text-sm text-success">Disetujui {r.request.decider || 'atasan'} · {hhmm(r.request.start)}–{hhmm(r.request.end)} · {r.request.reason}</div>
      )}
    </div>
  );
}

const SCAN_TXT = {
  masuk: ['Absen masuk', 'text-primary'], pulang: ['Absen pulang', 'text-primary'],
  istirahat_keluar: ['Istirahat keluar', 'text-warning'], istirahat_kembali: ['Kembali istirahat', 'text-warning'],
  dinas_keluar: ['Dinas luar keluar', 'text-info'], dinas_kembali: ['Kembali dinas luar', 'text-info'],
  tidak_dikenal: ['QR tidak dikenal', 'text-error'], nonaktif: ['Karyawan nonaktif', 'text-error'],
};

function Recent({ tick, pending }) {
  const [srv] = useData(['lp', 'recent'], () => rpc('lp_recent_scans', { p_limit: 8 }), { staleTime: Infinity, refetchOnWindowFocus: false });
  const list = srv ? [...(pending || []).slice().reverse(), ...srv].slice(0, 10) : null;
  return (
    <div class="max-h-72 overflow-auto rounded-2xl bg-base-100 px-4 py-2 text-sm duo:max-h-none duo:min-h-0 duo:flex-1">
      <div class="py-1 text-xs font-bold tracking-wide text-base-content/60">SCAN TERAKHIR</div>
      {!list ? <Spinner /> : list.length ? list.map((s) => {
        const [l, c] = SCAN_TXT[s.kind] || [s.kind, ''];
        return (
          <div class="flex justify-between gap-2 border-b border-base-200 py-1.5 last:border-0">
            <span class="truncate">{fmtTime(s.time)} · {s.name || '–'}</span>
            <b class={`shrink-0 ${s.note ? 'text-error' : c}`}>{l}{s.note ? ' · ' + (/tanpa/i.test(s.note) ? 'tanpa izin' : /belum disetujui/.test(s.note) ? 'izin belum disetujui' : 'lewat batas') : ''}{s.pending ? <span class="ml-1 font-normal text-base-content/50">· menunggu kirim</span> : null}</b>
          </div>
        );
      }) : <div class="py-3 text-base-content/50">Belum ada scan hari ini.</div>}
    </div>
  );
}

const EXIT_ST = {
  istirahat: (x) => [`Sedang istirahat · ${x.minutes} mnt`, 'badge-warning'],
  istirahat_lewat: (x) => [`Istirahat · lewat ${x.minutes - x.limit} mnt`, 'badge-error'],
  kembali: (x) => [`Sudah kembali · istirahat ${x.minutes} mnt`, 'badge-success'],
  kembali_lewat: (x) => [`Kembali · istirahat ${x.minutes} mnt (lewat)`, 'badge-error'],
  dinas_luar: (x) => [`Dinas luar · disetujui, s.d. ${hhmm(x.request && x.request.end)}`, 'badge-info'],
  dinas_lewat: (x) => [`Dinas luar · lewat izin (s.d. ${hhmm(x.request && x.request.end)})`, 'badge-error'],
  dinas_tanpa_izin: (x) => [x.request && x.request.status === 'pending' ? 'Dinas luar · izin belum disetujui' : 'Dinas luar · tanpa izin', 'badge-error'],
  kembali_dinas: () => ['Kembali dinas luar · sesuai izin', 'badge-success'],
  kembali_lewat_izin: () => ['Kembali dinas luar · lewat izin', 'badge-error'],
  kembali_tanpa_izin: () => ['Kembali dinas luar · tanpa izin', 'badge-error'],
};

// Kotak angka bisa diketuk untuk melihat daftar karyawannya (ketuk lagi untuk kembali).
const STAT_F = {
  hadir: ['Hadir hari ini', (r) => !!r.check_in],
  terlambat: ['Terlambat', (r) => r.status === 'terlambat'],
  tidak: ['Tidak hadir', (r) => r.status === 'tidak_hadir'],
};

// Tab Absensi: daftar semua karyawan hari ini; chip di atas daftar menyaring.
const ABS_F = {
  semua: ['Semua', () => true],
  hadir: ['Hadir', (r) => !!r.check_in],
  terlambat: ['Terlambat', (r) => r.status === 'terlambat'],
  tidak: ['Tidak hadir', (r) => r.status === 'tidak_hadir'],
  belum: ['Belum datang', (r) => r.is_work && !r.check_in && r.status !== 'tidak_hadir'],
  pulang: ['Sudah pulang', (r) => !!r.check_out],
  tanpa: ['Pulang tanpa approval', (r) => !!r.tanpa],
};
const ORDER = { terlambat: 0, tidak_hadir: 1, sesuai: 2, belum_mulai: 3, masuk_saat_libur: 0, masuk_tanpa_jadwal: 0, libur: 5, tanpa_jadwal: 6 };

function AbsensiTab({ rows, exits, q }) {
  const [f, setF] = useState('semua');
  const out = {}; (exits || []).forEach((x) => { if (!x.back_at) out[x.nik] = x; });
  const people = rows.filter(ABS_F[f][1]).filter((r) => !q || `${r.name} ${r.nik} ${r.department || ''}`.toLowerCase().includes(q))
    .sort((x, y) => (ORDER[x.status] ?? 4) - (ORDER[y.status] ?? 4) || x.name.localeCompare(y.name));
  const tone = { terlambat: 'text-error', tidak: 'text-error', tanpa: 'text-warning' };
  const status = (r) => {
    const x = out[r.nik];
    if (x) return x.kind === 'istirahat' ? ['Sedang istirahat', 'badge-warning'] : ['Dinas luar', 'badge-info'];
    if (r.check_out && r.tanpa) return ['Pulang · belum disetujui', 'badge-warning'];
    if (r.check_out) return ['Pulang', 'badge-info'];
    if (r.is_work && !r.check_in && r.status !== 'tidak_hadir') return ['Belum datang', 'badge-neutral'];
    const [l, k] = ST[r.status] || [r.status, 'badge-neutral'];
    return [`${l}${r.late > 0 ? ` ${r.late} mnt` : ''}`, k];
  };
  return (<>
    <div class="mb-2 flex flex-wrap gap-1.5 pendek:mb-1 pendek:flex-nowrap pendek:overflow-x-auto">
      {Object.entries(ABS_F).map(([k, [l, fn]]) => {
        const n = rows.filter(fn).length;
        return (
          <button type="button" onClick={() => setF(k)} class={`inline-flex shrink-0 items-center gap-1 rounded-full border-[1.5px] px-2.5 py-1 text-xs font-semibold pendek:py-0.5 ${f === k ? 'border-primary bg-primary/10 text-primary' : 'border-base-300 bg-base-100'}`}>
            {l} <b class={`text-sm ${f !== k && n ? tone[k] || '' : ''}`}>{n}</b></button>
        );
      })}
    </div>
    <div class="rounded-2xl bg-base-100 px-4 pb-2 text-sm pendek:px-2.5 pendek:text-[13px]">
      <div class="sticky top-0 z-[1] grid grid-cols-[1.8fr_1.3fr_1.2fr_1.4fr] gap-2 border-b border-base-300 bg-base-100 py-2 text-xs font-bold text-base-content/60 pendek:grid-cols-[2.2fr_1fr_1fr_1.2fr] pendek:py-1">
        <span>NAMA KARYAWAN</span><span>SHIFT</span><span>MASUK – PULANG</span><span>STATUS</span>
      </div>
      {people.length ? people.map((r) => {
        const [l, k] = status(r);
        return (
          <div class="grid grid-cols-[1.8fr_1.3fr_1.2fr_1.4fr] items-center gap-2 border-b border-base-200 py-1.5 last:border-0 pendek:grid-cols-[2.2fr_1fr_1fr_1.2fr] pendek:py-1 pendek:leading-tight">
            <span class="min-w-0"><b class="block truncate">{r.name}</b><span class="block truncate text-xs text-base-content/50">{r.department || '–'}</span></span>
            <span class="text-xs"><span class="pendek:hidden">{shiftText(r)}</span><span class="hidden whitespace-nowrap pendek:inline">{r.shift_name ? `${r.shift_name}${r.start ? ` ${fmtTime(r.start)}` : ''}` : 'Tanpa jadwal'}</span></span>
            <span>{r.check_in ? `${fmtTime(r.check_in)} – ${r.check_out ? fmtTime(r.check_out) : '…'}` : '–'}</span>
            <span><span class={`badge badge-soft h-auto whitespace-normal py-1 text-left font-bold pendek:badge-sm pendek:py-0.5 ${k}`}>{l}</span></span>
          </div>
        );
      }) : <p class="py-6 text-center text-base-content/50">Tidak ada karyawan.</p>}
    </div>
  </>);
}

// Tab Istirahat: siapa yang sedang istirahat (paling lama di atas) dan yang sudah kembali hari ini.
function IstirahatTab({ exits }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const h = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(h); }, []);
  const [all, setAll] = useState(false);
  const ist = (exits || []).filter((x) => x.kind === 'istirahat');
  const mins = (x) => Math.max(0, Math.floor(((x.back_at ? Date.parse(x.back_at) : now) - Date.parse(x.out_at)) / 60000));
  const lim = (x) => x.limit || 60;
  const out = ist.filter((x) => !x.back_at).sort((a, b) => Date.parse(a.out_at) - Date.parse(b.out_at));
  const back = ist.filter((x) => x.back_at).sort((a, b) => Date.parse(b.back_at) - Date.parse(a.back_at));
  const late = out.filter((x) => mins(x) > lim(x)).length;
  const limit = ist.length ? lim(ist[0]) : 60;
  const cols = 'grid grid-cols-[1.7fr_0.8fr_1.2fr_2.2fr] items-center gap-2';
  const Who = ({ x }) => <span class="min-w-0"><b class="block truncate">{x.name}</b><span class="text-xs text-base-content/50">{x.department || '–'}</span></span>;
  return (<>
    <div class="mb-2 flex flex-wrap items-center gap-1.5 text-xs font-semibold">
      <span class="rounded-full border-[1.5px] border-base-300 bg-base-100 px-2.5 py-1">Sedang istirahat <b class={`text-sm ${out.length ? 'text-warning' : ''}`}>{out.length}</b></span>
      <span class="rounded-full border-[1.5px] border-base-300 bg-base-100 px-2.5 py-1">Lewat batas <b class={`text-sm ${late ? 'text-error' : ''}`}>{late}</b></span>
      <span class="rounded-full border-[1.5px] border-base-300 bg-base-100 px-2.5 py-1">Sudah kembali <b class={`text-sm ${back.length ? 'text-success' : ''}`}>{back.length}</b></span>
      <span class="ml-1 font-normal text-base-content/50">batas {limit} menit</span>
    </div>
    <div class="rounded-2xl bg-base-100 px-4 pb-2 text-sm">
      <div class="flex items-center gap-2 py-3"><b class="text-base">Sedang istirahat</b><span class="ml-auto text-xs text-base-content/50">Paling lama di atas · diperbarui tiap menit</span></div>
      <div class={`${cols} border-b border-base-300 pb-2 text-xs font-bold text-base-content/60`}><span>NAMA KARYAWAN</span><span>SHIFT</span><span>JAM SCAN</span><span>LAMA ISTIRAHAT</span></div>
      {out.length ? out.map((x) => {
        const m = mins(x), over = m > lim(x);
        return (
          <div class={`${cols} border-b border-base-200 py-2`}>
            <Who x={x} /><span>{x.shift || '–'}</span><span>{fmtTime(x.out_at)} keluar</span>
            <span><div class={`text-xs font-bold ${over ? 'text-error' : 'text-warning'}`}>{over ? `Lewat batas · ${m} mnt` : `Sedang istirahat · ${m} mnt`}</div>
              <div class="mt-1 h-1.5 rounded bg-base-200"><div class={`h-1.5 rounded ${over ? 'bg-error' : 'bg-warning'}`} style={{ width: `${Math.min(100, Math.round((m / lim(x)) * 100))}%` }} /></div></span>
          </div>
        );
      }) : <p class="py-5 text-center text-base-content/50">Tidak ada karyawan yang sedang istirahat.</p>}
      <div class="flex items-center gap-2 pb-1 pt-4"><b class="text-base">Sudah kembali</b><span class="text-xs text-base-content/50">{back.length} orang</span></div>
      {back.length ? (all ? back : back.slice(0, 5)).map((x) => {
        const m = mins(x), over = m > lim(x);
        return (
          <div class={`${cols} border-b border-base-200 py-2 last:border-0`}>
            <Who x={x} /><span>{x.shift || '–'}</span><span>{fmtTime(x.out_at)} → {fmtTime(x.back_at)}</span>
            <span><span class={`badge badge-soft h-auto py-1 font-bold ${over ? 'badge-error' : 'badge-success'}`}>Kembali · {m} mnt{over ? ` (lewat ${m - lim(x)})` : ''}</span></span>
          </div>
        );
      }) : <p class="py-4 text-center text-base-content/50">Belum ada yang kembali dari istirahat.</p>}
      {!all && back.length > 5 && <button type="button" class="btn btn-link btn-sm px-0" onClick={() => setAll(true)}>Lihat {back.length - 5} lainnya</button>}
    </div>
  </>);
}

const TABS = [['absen', 'Absensi', ClipboardCheck], ['ist', 'Istirahat', Coffee], ['jadwal', 'Jadwal', CalendarCheck], ['hp', 'Izin HP', Smartphone], ['luar', 'Dinas luar', DoorOpen]];

// Hemat daya tablet: 30 dtk tanpa scan -> baca kamera 4x/dtk (normal 15x);
// 5 menit tanpa scan/sentuhan -> kamera mati, layar meredup, ketuk untuk scan lagi.
// Kamera juga mati saat layar terkunci / aplikasi lain dibuka.
const ECO_MS = 30_000, SLEEP_MS = 5 * 60_000;

export default function LpDoor() {
  const { profile: p, shifts } = useApp();
  const qc = useQueryClient();
  const [mode, setMode] = useState('absen');
  const activeAt = useRef(Date.now());
  const [power, setPower] = useState('aktif'); // aktif | hemat | tidur
  // Layar pendek (tablet 8" mendatar): kamera lebih kecil agar daftar karyawan muat lebih banyak.
  const [short, setShort] = useState(() => matchMedia('(orientation: landscape) and (max-height: 720px)').matches);
  useEffect(() => {
    const mq = matchMedia('(orientation: landscape) and (max-height: 720px)');
    const on = () => setShort(mq.matches);
    mq.addEventListener ? mq.addEventListener('change', on) : mq.addListener(on);
    return () => (mq.removeEventListener ? mq.removeEventListener('change', on) : mq.removeListener(on));
  }, []);
  const [visible, setVisible] = useState(document.visibilityState !== 'hidden');
  const wakeUp = () => { activeAt.current = Date.now(); setPower('aktif'); };
  useEffect(() => {
    const h = setInterval(() => {
      const idle = Date.now() - activeAt.current;
      setPower(idle >= SLEEP_MS ? 'tidur' : idle >= ECO_MS ? 'hemat' : 'aktif');
    }, 2000);
    const vis = () => { const v = document.visibilityState !== 'hidden'; setVisible(v); if (v) wakeUp(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(h); document.removeEventListener('visibilitychange', vis); };
  }, []);
  const [result, setResult] = useState(null);
  const closeDaftar = useMemo(() => () => setResult((r) => (r && r.status === 'tidak_dikenal' ? null : r)), []);
  // Kartu hasil scan tampil 10 detik, lalu kembali ke petunjuk 1 baris (Scan Terakhir terlihat penuh).
  useEffect(() => { if (!result) return; const h = setTimeout(() => setResult(null), result.status === 'tidak_dikenal' ? 60_000 : 10_000); return () => clearTimeout(h); }, [result]);
  const [tab, setTab] = useState('absen');
  const [dept, setDept] = useState('');
  const [online, setOnline] = useState(navigator.onLine);
  const [tick, setTick] = useState(0);
  const loadSnapRef = useRef(null);
  const busy = useRef(false);
  const last = useRef({ text: '', t: 0, mode: '' });
  const modeRef = useRef(mode); modeRef.current = mode;

  // Data tabel diisi oleh lp_poll (1 permintaan berkala); queryFn hanya cadangan saat pertama dibuka.
  const POLLED = { staleTime: Infinity, refetchOnWindowFocus: false };
  const [rows, err, reload] = useData(['lp', 'rekap', p.today], () => rpc('lp_rekap', { p_date: p.today }), POLLED);
  const [exits] = useData(['lp', 'exits', p.today], () => rpc('lp_exits', { p_date: p.today }), POLLED);
  const [flags] = useData(['lp', 'pulang-flags', p.today], () => rpc('lp_pulang_flags', { p_date: p.today }), POLLED);
  const refetchFlags = () => loadSnapRef.current && loadSnapRef.current(true);
  const depts = useMemo(() => [...new Set((rows || []).map((r) => r.department).filter(Boolean))].sort(), [rows]);
  const fr = useMemo(() => {
    const fs = new Set((flags || []).map((f) => f.nik));
    return (rows || []).filter((r) => !dept || r.department === dept).map((r) => (fs.has(r.nik) ? { ...r, tanpa: true } : r));
  }, [rows, dept, flags]);
  const fx = useMemo(() => (exits || []).filter((r) => !dept || r.department === dept), [exits, dept]);

  // Pengumuman suara saat istirahat habis (tepat di batas), lalu diulang 2x: lewat 10 dan 20 menit.
  const [soundOn, setSoundOn] = useState(() => { try { return localStorage.getItem('lp-suara') !== '0'; } catch { return true; } });
  const [audioOk, setAudioOk] = useState(isUnlocked());
  const [notice, setNotice] = useState(null);
  const exitsRef = useRef(exits); exitsRef.current = exits;
  const soundRef = useRef(soundOn); soundRef.current = soundOn;
  // Peringatan pulang tanpa approval: layar besar + suara, diulang 1× setelah 15 dtk bila belum dicek, tutup sendiri 45 dtk.
  const [palert, setPalert] = useState(null);
  const palertT = useRef([]);
  const clearPalert = () => { palertT.current.forEach(clearTimeout); palertT.current = []; };
  const speakPalert = (r) => { if (soundRef.current && isUnlocked()) announceAlert(pulangAlertText(r.name, r.department, r.pulang_status)); };
  const openPulangAlert = (r, photo) => {
    clearPalert(); setPalert({ ...r, photo });
    speakPalert(r);
    palertT.current = [setTimeout(() => speakPalert(r), 15_000), setTimeout(() => setPalert(null), 45_000), setTimeout(() => refetchFlags(), 5_000)];
  };
  const ackPalert = (r) => {
    clearPalert(); setPalert(null); stopAll();
    setAcked((x) => ({ ...x, [r.nik]: Date.now() }));
    rpc('lp_pulang_ack', { p_nik: r.nik }).catch(() => {});
    refetchFlags();
  };
  const [acked, setAcked] = useState({});
  const toggleSound = () => { const v = !soundOn; setSoundOn(v); try { localStorage.setItem('lp-suara', v ? '1' : '0'); } catch { /* abaikan */ } if (!v) stopAll(); };
  useEffect(() => {
    const check = () => {
      const now = Date.now();
      // Catatan pengumuman disimpan di perangkat (bukan hanya di memori) agar tidak terulang
      // saat halaman dimuat ulang, tablet bangun dari mode tidur, atau aplikasi terbuka di 2 tab.
      const KEY = 'lp-suara-told', day = new Date().toLocaleDateString('sv');
      let store = {}; try { store = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { store = {}; }
      if (store.day !== day) store = { day, m: {} };
      const told = store.m;
      for (const x of exitsRef.current || []) {
        if (x.kind !== 'istirahat' || x.back_at) continue;
        const lim = x.limit || 60, m = Math.floor((now - Date.parse(x.out_at)) / 60000);
        if (m < lim) continue;
        // Pengumuman: saat istirahat habis, lalu diulang 2x saja (lewat 10 dan 20 menit). Maksimal 3x.
        const stage = Math.min(2, Math.floor((m - lim) / 10));
        if (told[x.id] !== undefined && told[x.id] >= stage) continue;
        if (soundRef.current && !isUnlocked()) continue; // tunggu layar disentuh sekali agar suara bisa diputar
        const first = told[x.id] === undefined;
        told[x.id] = stage;
        try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* abaikan */ }
        const over = stage * 10;
        setNotice({ name: x.name, dept: x.department, out: x.out_at, m, over, t: now });
        // Bila baru terlihat setelah lewat 20 menit (mis. tablet baru dinyalakan): cukup 1x pengumuman.
        if (soundRef.current) announce(breakOverText(x.name, x.department, first && stage > 0 ? m - lim : over));
      }
    };
    check();
    const h = setInterval(check, 30_000);
    return () => clearInterval(h);
  }, [exits]);
  useEffect(() => { if (!notice) return; const h = setTimeout(() => setNotice(null), 15_000); return () => clearTimeout(h); }, [notice]);

  // ---- data hari ini di tablet + antrian kirim ----
  const stateRef = useRef(null);      // keadaan lokal (snapshot + scan yang belum terkirim)
  const offsetRef = useRef(0);        // selisih jam tablet vs server (ms)
  const pendingRef = useRef([]);      // salinan antrian di memori, berurutan
  const [pending, setPending] = useState([]);
  const [snapAt, setSnapAt] = useState(null);
  const flushingRef = useRef(false);
  const etagRef = useRef(null);       // versi snapshot yang sudah diterapkan


  const applySnap = (snap) => {
    const st = buildState(snap);
    for (const it of pendingRef.current) {           // scan yang belum terkirim tetap berlaku
      const e = it.h && st.byHash[it.h];
      if (e) decide(st, e, it.mode, Date.parse(it.at));
    }
    stateRef.current = st;
  };
  const loadSnap = async (force) => {
    if (flushingRef.current) return; // tunggu antrian selesai agar scan tidak terhitung dua kali
    try {
      const t0 = Date.now();
      // Satu permintaan untuk semua data tablet. Server membalas {same:true} bila tidak ada perubahan (hemat kuota & baterai).
      const res = await rpc('lp_poll', { p_etag: force === true ? null : etagRef.current });
      offsetRef.current = Date.parse(res.now) - Math.round((t0 + Date.now()) / 2);
      if (!res.same) {
        etagRef.current = res.etag || null;
        try { localStorage.setItem(SNAP_KEY, JSON.stringify(res.snap)); } catch { /* penuh */ }
        applySnap(res.snap);
        const d = res.today || p.today;
        qc.setQueryData(['lp', 'rekap', d], res.rekap);
        qc.setQueryData(['lp', 'exits', d], res.exits);
        qc.setQueryData(['lp', 'pulang-flags', d], res.flags);
        qc.setQueryData(['lp', 'recent'], res.recent);
      }
      setSnapAt(Date.now()); setOnline(true);
    } catch (e) { if (isNetwork(e)) setOnline(false); }
  };
  loadSnapRef.current = loadSnap;
  const syncPending = async () => {
    const items = await doorQueue.all();
    pendingRef.current = items;
    setPending(items.map((it) => ({ time: it.at, kind: it.kind || it.mode, name: it.name, note: it.note, pending: true })));
  };
  const flushQueue = async () => {
    flushingRef.current = true;
    let r;
    try { r = await doorQueue.flush(async (it) => { await sendScan(it); }); await syncPending(); } finally { flushingRef.current = false; }
    if (r.sent) { setTick((x) => x + 1); loadSnap(true); }
    if (!r.busy) setOnline(r.left === 0 || navigator.onLine);
  };

  useEffect(() => {
    try { const cached = JSON.parse(localStorage.getItem(SNAP_KEY) || 'null'); if (cached && cached.today === p.today) { applySnap(cached); etagRef.current = cached.etag || null; } } catch { /* abaikan */ }
    syncPending().then(() => { loadSnap(); flushQueue(); });
    const h1 = setInterval(loadSnap, 30_000), h2 = setInterval(flushQueue, 8_000);
    // Muat ulang otomatis sekali sehari pukul 03.00–04.59 (memori tablet segar & versi aplikasi terbaru), hanya bila tidak ada scan yang menunggu dikirim.
    const h3 = setInterval(() => {
      const jam = Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', hour12: false }));
      const hari = new Date().toLocaleDateString('sv', { timeZone: 'Asia/Jakarta' });
      let last = ''; try { last = localStorage.getItem('lp-muat-ulang') || ''; } catch { /* abaikan */ }
      if (jam >= 3 && jam < 5 && last !== hari && (pendingRef.current || []).length === 0 && navigator.onLine) {
        try { localStorage.setItem('lp-muat-ulang', hari); } catch { /* abaikan */ }
        location.reload();
      }
    }, 10 * 60_000);
    const on = () => { setOnline(true); flushQueue(); loadSnap(); }, off = () => setOnline(false);
    addEventListener('online', on); addEventListener('offline', off);
    let lock;
    const wake = () => navigator.wakeLock && navigator.wakeLock.request('screen').then((l) => { lock = l; }).catch(() => {});
    wake(); document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(h1); clearInterval(h2); clearInterval(h3); removeEventListener('online', on); removeEventListener('offline', off); document.removeEventListener('visibilitychange', wake); lock && lock.release(); };
  }, []);

  const show = (r, photo) => {
    if (r.kind === 'pulang' && r.pulang_ok === false) openPulangAlert(r, photo);
    const [tone] = verdictOf(r);
    beep(tone === 'ok' || tone === 'muted');
    navigator.vibrate && navigator.vibrate(tone === 'bad' ? [80, 60, 80] : 60);
    setResult({ ...r, photo });
  };

  const onScan = async (text, video) => {
    const now = Date.now(), m = modeRef.current;
    activeAt.current = now; setPower('aktif');
    if (busy.current || (text === last.current.text && m === last.current.mode && now - last.current.t < 3000)) return;
    last.current = { text, t: now, mode: m };
    busy.current = true;
    try {
      const at = new Date(now + offsetRef.current).toISOString();
      const photo = snapshot(video);
      const st = stateRef.current;
      let h = null;
      try { h = crypto.subtle ? await sha256(text) : null; } catch { h = null; }
      let e = st && h ? st.byHash[h] : null;
      // ID card berisi NIK dengan angka 0 di depan (012345) sedangkan data tanpa 0 (12345)
      if (!e && st && h && /^0+\d+$/.test(text.trim())) {
        try { const h0 = await sha256(text.trim().replace(/^0+/, '')); e = st.byHash[h0] || null; } catch { /* abaikan */ }
      }
      if (e) {
        // keputusan instan dari data di tablet, kirim di latar belakang
        const r = decide(st, e, m, Date.parse(at));
        show(r, photo);
        if (r.status !== 'duplikat') {
          const note = r.verdict === 'tanpa_izin' ? 'tanpa izin' : r.verdict === 'menunggu_approval' ? 'izin belum disetujui' : r.verdict === 'lewat_batas' ? 'lewat batas' : null;
          await doorQueue.push({ cid: uuid(), qr: text, h, mode: m, at, photo, name: e.name, kind: r.kind, note });
          await syncPending();
          flushQueue();
        }
      } else if (navigator.onLine) {
        // belum ada di data tablet (mis. karyawan baru): tanya server langsung
        const r = await sendScan({ cid: uuid(), qr: text, mode: m, photo, at });
        show({ ...r, qr: text }, photo); setTick((x) => x + 1); loadSnap(true);
      } else {
        await doorQueue.push({ cid: uuid(), qr: text, h, mode: m, at, photo, name: '(tidak dikenal)', kind: 'tidak_dikenal' });
        await syncPending();
        show({ status: 'tidak_dikenal', qr: text }, photo);
      }
    } catch (err2) {
      beep(false);
      setResult({ status: 'error', message: isNetwork(err2) ? 'Koneksi terputus. Coba scan ulang.' : err2.message });
    }
    setTimeout(() => { busy.current = false; }, 400);
  };

  return (
    <div class="flex h-[100dvh] flex-col bg-base-200" onPointerDown={() => { wakeUp(); if (!audioOk && unlock()) setAudioOk(true); }}>
      {power === 'tidur' && (
        <button type="button" class="fixed inset-0 z-50 flex cursor-pointer flex-col items-center justify-center gap-4 bg-black/85 text-white" onPointerDown={(e) => e.stopPropagation()} onClick={wakeUp}>
          <Moon size={56} class="text-warning" />
          <b class="text-4xl">Ketuk layar untuk scan</b>
          <span class="text-lg opacity-80">Kamera istirahat untuk menghemat baterai</span>
          <div class="mt-4 opacity-90"><Clock /></div>
        </button>
      )}
      <header class="noprint shrink-0">
        <div class="flex h-16 items-center gap-2 bg-primary px-3 text-primary-content sm:gap-4 sm:px-5 pendek:h-11">
          <span class="shrink-0 rounded-lg bg-white px-2 py-1 text-base font-black text-primary sm:px-2.5 sm:text-lg">MITRA<span class="text-error">10</span></span>
          <div class="min-w-0 leading-tight"><div class="hidden text-[11px] tracking-[0.15em] opacity-85 md:block pendek:hidden">PINTU KARYAWAN · PASAR BARU</div><b class="block truncate text-sm sm:text-base">LP-PK<span class="hidden sm:inline"> · Scan &amp; Rekap</span></b></div>
          <div class="ml-auto"><Clock /></div>
          {pending.length > 0 && <span class="badge badge-sm badge-warning font-bold" title="Scan tersimpan di tablet, dikirim otomatis"><CloudUpload size={12} /> {pending.length}<span class="hidden md:inline"> scan menunggu dikirim</span></span>}
          <span class={`badge badge-sm font-bold ${online ? 'badge-success' : 'badge-error'}`} title={snapAt ? `Data tablet diperbarui ${fmtTime(new Date(snapAt))}` : 'Memuat data tablet…'}>{online ? <Wifi size={12} /> : <WifiOff size={12} />}<span class="hidden sm:inline"> {online ? 'Online' : 'Offline'}</span></span>
          <button type="button" onClick={toggleSound} aria-pressed={soundOn} title={soundOn && !audioOk ? 'Ketuk layar sekali untuk mengaktifkan suara' : ''}
            aria-label={soundOn ? (audioOk ? 'Suara aktif' : 'Ketuk untuk aktifkan suara') : 'Suara mati'} class={`btn btn-sm shrink-0 gap-1 rounded-full border-0 ${soundOn ? (audioOk ? 'bg-success text-success-content' : 'bg-warning text-warning-content') : 'bg-white/25 text-primary-content'}`}>
            {soundOn ? <Volume2 size={14} /> : <VolumeX size={14} />}<span class="hidden md:inline">{soundOn ? (audioOk ? 'Suara aktif' : 'Ketuk untuk aktifkan suara') : 'Suara mati'}</span></button>
          <a href="#/menu" class="btn btn-ghost btn-sm btn-square shrink-0 text-primary-content" aria-label="Menu"><IMenu size={20} /></a>
        </div>
        <div class="h-1.5" style="background: linear-gradient(90deg,#e2231a 0 33%,#ffcc00 33% 66%,#fff 66%)" />
        {notice && (
          <div role="status" aria-live="polite" class="mx-4 mt-3 flex items-center gap-3 rounded-2xl border-2 border-warning bg-warning/15 px-4 py-2.5">
            <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-warning text-warning-content"><AlarmClock size={20} /></span>
            <div class="min-w-0"><b class="block text-base">{notice.over > 0 ? `${notice.name} lewat batas istirahat ${notice.over} menit` : `Waktu istirahat ${notice.name} sudah selesai`}</b>
              <span class="text-sm text-base-content/60">{notice.dept || '–'} · keluar {fmtTime(notice.out)} · {notice.m} menit</span></div>
            <button type="button" class="btn btn-ghost btn-sm ml-auto" onClick={() => setNotice(null)} aria-label="Tutup">✕</button>
          </div>
        )}
      </header>
      <main class="grid min-h-0 flex-1 gap-4 overflow-auto p-3 sm:p-4 duo:grid-cols-[minmax(340px,500px)_1fr] duo:overflow-hidden pendek:grid-cols-[minmax(270px,320px)_1fr] pendek:gap-2 pendek:p-2">
        <section class="flex min-w-0 flex-col gap-3 duo:min-h-0 pendek:gap-2">
          <div class="relative">
            {visible && power !== 'tidur'
              ? <Scanner camera="user" onScan={onScan} hint="Arahkan QR karyawan ke kamera" height={short ? 150 : 210} fps={power === 'hemat' ? 4 : 8} lite />
              : <div class="flex h-[210px] pendek:h-[150px] flex-col items-center justify-center gap-2 rounded-box bg-neutral text-neutral-content"><Moon size={28} /><b>Kamera istirahat</b><span class="text-sm opacity-80">Ketuk layar untuk scan</span></div>}
            {power === 'hemat' && <span class="pointer-events-none absolute right-3 top-3 z-10 inline-flex items-center gap-1 rounded-md bg-success px-2 py-1 text-xs font-bold text-success-content"><Leaf size={12} /> Hemat daya</span>}
            <span class="pointer-events-none absolute left-3 top-3 z-10 rounded-md bg-primary px-2 py-1 text-xs font-bold text-primary-content">Mode: {MODE_LABEL[mode]}</span>
          </div>
          <div>
            <div class="mb-1.5 text-xs font-bold tracking-wide text-base-content/60 pendek:hidden">PILIH JENIS SCAN</div>
            <div class="grid grid-cols-3 gap-2" role="group" aria-label="Jenis scan">
              {MODES.map(([k, l, d, I]) => (
                <button type="button" aria-pressed={mode === k} onClick={() => { setMode(k); last.current = { text: '', t: 0, mode: '' }; }}
                  class={`flex min-h-16 flex-col items-center justify-center gap-0.5 rounded-xl border-2 pendek:min-h-11 pendek:py-1 ${mode === k ? 'border-primary bg-primary text-primary-content' : 'border-base-300 bg-base-100'}`}>
                  <I size={20} class={mode === k ? 'text-warning' : 'text-primary'} />
                  <b class="text-sm">{l}</b><span class={`text-[11px] pendek:hidden ${mode === k ? 'opacity-85' : 'text-base-content/60'}`}>{d}</span>
                </button>
              ))}
            </div>
          </div>
          <ResultCard r={result} />
          <Recent tick={tick} pending={pending} />
        </section>
        <section class="flex min-w-0 flex-col gap-3 duo:min-h-0 pendek:gap-1.5">
          <div class="flex items-center gap-1 overflow-x-auto rounded-xl bg-base-300/60 p-1">
            {TABS.map(([k, l, I]) => {
              const cnt = k === 'absen' ? (fr ? `${fr.filter((r) => r.check_in).length}/${fr.filter((r) => r.is_work).length}` : null)
                : k === 'ist' ? fx.filter((x) => x.kind === 'istirahat' && !x.back_at).length
                : k === 'jadwal' ? (fr ? fr.filter((r) => ['terlambat', 'tidak_hadir', 'masuk_saat_libur', 'masuk_tanpa_jadwal'].includes(r.status)).length : null)
                : k === 'luar' ? fx.filter((x) => x.kind === 'dinas_luar' && !x.back_at).length : null;
              const warn = k === 'jadwal' && cnt ? 'bg-error/15 text-error' : k === 'ist' && cnt ? 'bg-warning/20 text-warning-content' : 'bg-base-100';
              const on = tab === k ? (k === 'ist' ? 'bg-warning text-warning-content shadow' : 'bg-primary text-primary-content shadow') : 'text-base-content/80';
              return (
                <button type="button" onClick={() => setTab(k)} class={`flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-bold ${on}`}><I size={15} /> {l}
                  {cnt !== null && cnt !== 0 && cnt !== undefined && <span class={`rounded-full px-1.5 text-[10px] ${tab === k ? 'bg-white/30' : warn}`}>{cnt}</span>}</button>
              );
            })}
            <select class="select select-sm ml-auto h-9 w-auto min-w-0 max-w-[9rem] shrink rounded-lg" value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Bagian">
              <option value="">Semua</option>
              {depts.map((d) => <option value={d}>{d}</option>)}
            </select>
          </div>
          <div class="pb-2 duo:min-h-0 duo:flex-1 duo:overflow-auto">
            <ErrorBox error={err} onRetry={reload} />
            {tab === 'ist' && (exits ? <IstirahatTab exits={fx} /> : !err && <Spinner />)}
            {tab === 'absen' && (rows ? <AbsensiTab rows={fr} exits={fx} q="" /> : !err && <Spinner />)}
            {tab === 'jadwal' && (rows ? <Kesesuaian rows={fr} shifts={shifts} q="" compact /> : !err && <Spinner />)}
            {tab === 'hp' && <Izin type="pakai_hp" date={p.today} dept={dept} q="" today={p.today} compact />}
            {tab === 'luar' && <Izin type="dinas_luar" date={p.today} dept={dept} q="" today={p.today} compact />}
          </div>
        </section>
      </main>
      {result && result.status === 'tidak_dikenal' && !palert && <DaftarBesar qr={result.qr} onClose={closeDaftar} />}
      {palert && (
        <div class="fixed inset-0 z-[200] flex items-center justify-center bg-slate-900/55 p-4" role="alertdialog" aria-label="Pulang belum disetujui">
          <div class="w-full max-w-[640px] overflow-hidden rounded-3xl bg-base-100 shadow-2xl">
            <div class="h-3 bg-[repeating-linear-gradient(135deg,#f59e0b_0_18px,#fbbf24_18px_36px)]" />
            <div class="flex items-center gap-4 p-5 pendek:p-4">
              {palert.photo ? <img src={palert.photo} alt="" class="h-28 w-28 shrink-0 -scale-x-100 rounded-2xl object-cover pendek:h-24 pendek:w-24" />
                : <div class="flex h-28 w-28 shrink-0 items-center justify-center rounded-2xl bg-warning/20 text-3xl font-black text-warning pendek:h-24 pendek:w-24">{palert.name.split(' ').slice(0, 2).map((w) => w[0]).join('')}</div>}
              <div class="min-w-0 flex-1">
                <span class="inline-block rounded-full bg-warning/20 px-2.5 py-1 text-xs font-extrabold tracking-wide text-warning-content">🔊 PULANG BELUM DISETUJUI</span>
                <div class="mt-1 truncate text-3xl font-black leading-tight pendek:text-2xl">{palert.name}</div>
                <div class="text-sm text-base-content/60">{palert.department}{palert.shift ? ` · Shift ${palert.shift}${palert.shift_end ? ` s/d ${fmtTime(palert.shift_end)}` : ''}` : ''}</div>
                <div class="mt-1.5 text-[15px]"><b>Scan pulang {fmtTime(palert.time)}</b> · izin pulang <b class="text-warning">{palert.pulang_status === 'pending' ? 'masih menunggu' : palert.pulang_status === 'rejected' ? 'ditolak' : 'belum diminta'}</b></div>
              </div>
            </div>
            <div class="mx-5 rounded-xl bg-base-200 px-3.5 py-3 text-[13.5px] leading-relaxed">
              {palert.supervisor && <><b>Atasan:</b> {palert.supervisor} — atasan yang bertugas sudah dapat notifikasi.<br /></>}
              Jam pulang <b>tetap tercatat</b> dan ditandai "tanpa approval" di laporan.
            </div>
            <div class="flex gap-2.5 p-5 pendek:p-4">
              <button type="button" class="btn btn-lg flex-1 border-0 bg-base-200" onClick={() => speakPalert(palert)}>Putar ulang suara</button>
              <button type="button" class="btn btn-primary btn-lg flex-[2]" onClick={() => ackPalert(palert)}>Sudah dicek petugas ✓</button>
            </div>
            <p class="pb-3 text-center text-[11.5px] text-base-content/60">Suara diulang 1× bila belum ditekan dalam 15 detik · tertutup sendiri setelah 45 detik</p>
          </div>
        </div>
      )}
    </div>
  );
}
