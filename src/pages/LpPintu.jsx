import { useEffect, useMemo, useState } from 'preact/hooks';
import { RefreshCw, Search, Smartphone, DoorOpen, ClipboardCheck, CalendarCheck, Coffee } from 'lucide-preact';
import { useApp } from '../app.jsx';
import { rpc } from '../lib/supabase.js';
import { fmtTime, fmtDateLong, fmtDateTime, hhmm, REQ_LABEL } from '../lib/fmt.js';
import { Bar, Card, Badge, Shift, Spinner, ErrorBox, Empty, useData, Row, Page } from '../components/ui.jsx';

// Rekap untuk petugas LP di pintu karyawan (juga Manager, HR, Store Manager).
// Data dari lp_rekap() dan lp_izin() di database (0008_lp_pintu.sql).

export const ST = {
  sesuai: ['Hadir', 'badge-success'],
  terlambat: ['Terlambat', 'badge-warning'],
  tidak_hadir: ['Tidak hadir', 'badge-error'],
  belum_mulai: ['Belum mulai', 'badge-neutral'],
  libur: ['Libur', 'badge-neutral'],
  masuk_saat_libur: ['Masuk saat libur', 'badge-error'],
  masuk_tanpa_jadwal: ['Masuk tanpa jadwal', 'badge-error'],
  tanpa_jadwal: ['Tanpa jadwal', 'badge-neutral'],
};
const TIDAK_SESUAI = ['terlambat', 'tidak_hadir', 'masuk_saat_libur', 'masuk_tanpa_jadwal'];
const APPR = {
  disetujui: ['Ada approval atasan', 'badge-success'],
  menunggu: ['Approval menunggu', 'badge-warning'],
  ditolak: ['Pengajuan ditolak', 'badge-error'],
  belum_ada: ['Belum ada approval', 'badge-error'],
};
const REQ_ST = { approved: ['Disetujui', 'badge-success'], pending: ['Menunggu', 'badge-warning'], rejected: ['Ditolak', 'badge-error'] };
const PHASE = { berlangsung: ['Sedang berlangsung', 'badge-info'], akan_datang: ['Akan datang', 'badge-neutral'], selesai: ['Selesai', 'badge-neutral'] };

const B = ({ map, k }) => { const [l, c] = map[k] || [k, 'badge-neutral']; return <Badge kind={c}>{l}</Badge>; };

function Stat({ label, value, tone = '', active, onClick, chip }) {
  // Mode ringkas (tablet LP): chip kecil satu baris, tetap bisa diketuk untuk menyaring.
  if (chip) return (
    <button type="button" onClick={onClick} class={`inline-flex items-center gap-1 rounded-full border-[1.5px] px-2.5 py-1 text-xs font-semibold ${active ? 'border-primary bg-primary/10 text-primary' : 'border-base-300 bg-base-100'}`}>
      {label} <b class={`text-sm ${active ? '' : tone}`}>{value}</b>
    </button>
  );
  return (
    <button onClick={onClick} class={`stat place-items-start rounded-box border px-3 py-2 text-left ${active ? 'border-primary bg-primary/5' : 'border-base-300 bg-base-100'}`}>
      <div class="stat-title text-xs">{label}</div>
      <div class={`stat-value text-2xl ${tone}`}>{value}</div>
    </button>
  );
}

export const shiftText = (r) => r.shift_name ? `${r.shift_name}${r.start ? ` ${fmtTime(r.start)}–${fmtTime(r.end)}` : ''}` : 'Tanpa jadwal';
const match = (q) => (r) => !q || `${r.name} ${r.nik} ${r.department || ''}`.toLowerCase().includes(q);

function Absensi({ rows, shifts, q, compact }) {
  const [f, setF] = useState('semua');
  const kerja = rows.filter((r) => r.is_work);
  const n = {
    hadir: rows.filter((r) => r.check_in).length,
    terlambat: rows.filter((r) => r.status === 'terlambat').length,
    tidak_hadir: rows.filter((r) => r.status === 'tidak_hadir').length,
    belum_mulai: rows.filter((r) => r.status === 'belum_mulai').length,
    libur: rows.filter((r) => r.status === 'libur').length,
  };
  const FILT = {
    semua: () => true, hadir: (r) => !!r.check_in, terlambat: (r) => r.status === 'terlambat',
    tidak_hadir: (r) => r.status === 'tidak_hadir' || r.status === 'belum_mulai', libur: (r) => r.status === 'libur',
  };
  const list = rows.filter(FILT[f]).filter(match(q));
  const tog = (k) => setF(f === k ? 'semua' : k);
  return (<>
    <div class={compact ? 'mb-2 flex flex-wrap gap-1.5' : 'mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4'}>
      <Stat label={`Hadir (dari ${kerja.length} terjadwal)`} value={n.hadir} active={f === 'hadir'} onClick={() => tog('hadir')} chip={compact} />
      <Stat label="Terlambat" value={n.terlambat} tone={n.terlambat ? 'text-warning' : ''} active={f === 'terlambat'} onClick={() => tog('terlambat')} chip={compact} />
      <Stat label="Belum / tidak hadir" value={n.tidak_hadir + n.belum_mulai} tone={n.tidak_hadir ? 'text-error' : ''} active={f === 'tidak_hadir'} onClick={() => tog('tidak_hadir')} chip={compact} />
      <Stat label="Libur / cuti / sakit / izin" value={n.libur} active={f === 'libur'} onClick={() => tog('libur')} chip={compact} />
    </div>
    <Card>
      <div class="text-xs text-base-content/60">{f === 'semua' ? 'Semua karyawan' : 'Filter aktif, ketuk kotak angka lagi untuk melihat semua'} · {list.length} orang</div>
      {list.length ? list.map((r) => (
        <Row right={<div class="flex flex-col items-end gap-1"><B map={ST} k={r.status} />
          {r.check_in && <span class="text-xs text-base-content/60">{fmtTime(r.check_in)} – {r.check_out ? fmtTime(r.check_out) : '…'}{r.late > 0 ? ` · telat ${r.late} mnt` : ''}</span>}</div>}>
          <div class="flex items-center gap-2"><Shift code={r.shift} shifts={shifts} />
            <div class="min-w-0"><b class="block truncate">{r.name}</b>
              <div class="truncate text-xs text-base-content/50">{r.nik} · {r.department || '–'} · {shiftText(r)}</div></div></div>
        </Row>
      )) : <Empty>Tidak ada data.</Empty>}
    </Card>
  </>);
}

function ReqLines({ reqs }) {
  if (!reqs || !reqs.length) return null;
  return reqs.map((x) => (
    <div class="mt-1 rounded bg-base-200/60 px-2 py-1 text-xs">
      <b>{x.code}</b> {REQ_LABEL[x.type] || x.type}{x.new_shift ? ` → ${x.new_shift}` : ''}{x.corr_in || x.corr_out ? ` (${hhmm(x.corr_in) || '–'}–${hhmm(x.corr_out) || '–'})` : ''} · <B map={REQ_ST} k={x.status} />
      <div class="text-base-content/60">{x.reason}{x.decider ? ` · diputuskan ${x.decider}${x.decided_at ? ` ${fmtDateTime(x.decided_at)}` : ''}` : x.approver ? ` · menunggu ${x.approver}` : ''}</div>
    </div>
  ));
}

export function Kesesuaian({ rows, shifts, q, compact }) {
  const [f, setF] = useState('tidak');
  const bad = rows.filter((r) => TIDAK_SESUAI.includes(r.status));
  const ok = rows.filter((r) => r.status === 'sesuai' || r.status === 'libur');
  const tanpa = rows.filter((r) => r.status === 'tanpa_jadwal');
  const nApp = bad.filter((r) => r.approval === 'disetujui').length;
  const list = (f === 'tidak' ? bad : f === 'sesuai' ? ok : tanpa).filter(match(q));
  return (<>
    <div class={compact ? 'mb-2 flex flex-wrap gap-1.5' : 'mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4'}>
      <Stat label="Sesuai jadwal" value={ok.length} tone="text-success" active={f === 'sesuai'} onClick={() => setF('sesuai')} chip={compact} />
      <Stat label="Tidak sesuai" value={bad.length} tone={bad.length ? 'text-error' : ''} active={f === 'tidak'} onClick={() => setF('tidak')} chip={compact} />
      <Stat label="Tidak sesuai, ada approval" value={nApp} chip={compact} />
      <Stat label="Tanpa jadwal" value={tanpa.length} active={f === 'tanpa'} onClick={() => setF('tanpa')} chip={compact} />
    </div>
    <Card>
      <div class="text-xs text-base-content/60">
        {f === 'tidak' ? 'Terlambat, tidak hadir, atau masuk di luar jadwal; beserta status approval atasan untuk tanggal ini'
          : f === 'sesuai' ? 'Hadir tepat waktu sesuai shift, atau libur/cuti sesuai jadwal'
          : 'Belum ada jadwal di tanggal ini dan tidak absen'} · {list.length} orang
      </div>
      {list.length ? list.map((r) => (
        <div class="border-b border-base-300 py-2.5 last:border-0">
          <div class="flex items-start justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2"><Shift code={r.shift} shifts={shifts} />
              <div class="min-w-0"><b class="block truncate">{r.name}</b>
                <div class="truncate text-xs text-base-content/50">{r.nik} · {r.department || '–'} · {shiftText(r)}</div></div></div>
            <div class="flex shrink-0 flex-col items-end gap-1"><B map={ST} k={r.status} />{f === 'tidak' && <B map={APPR} k={r.approval} />}</div>
          </div>
          <div class="mt-1 text-xs text-base-content/60">
            {r.check_in ? `Masuk ${fmtTime(r.check_in)}${r.check_out ? `, pulang ${fmtTime(r.check_out)}` : ''}${r.late > 0 ? ` · terlambat ${r.late} menit` : ''}${r.source === 'koreksi' ? ' · hasil koreksi absen' : ''}` : 'Belum ada scan absen'}
          </div>
          <ReqLines reqs={r.requests} />
        </div>
      )) : <Empty>{f === 'tidak' ? 'Semua karyawan sesuai jadwal.' : 'Tidak ada data.'}</Empty>}
    </Card>
  </>);
}

export function Izin({ type, date, dept, q, today, compact }) {
  const [rows, err, reload] = useData(['lp', 'izin', type, date, dept], () => rpc('lp_izin', { p_date: date, p_type: type, p_dept: dept || null }),
    { refetchInterval: date === today ? 60_000 : false });
  const [f, setF] = useState('semua');
  if (err) return <ErrorBox error={err} onRetry={reload} />;
  if (!rows) return <Spinner />;
  const n = {
    approved: rows.filter((r) => r.status === 'approved').length,
    berlangsung: rows.filter((r) => r.phase === 'berlangsung').length,
    pending: rows.filter((r) => r.status === 'pending').length,
    rejected: rows.filter((r) => r.status === 'rejected').length,
  };
  const FILT = { semua: () => true, approved: (r) => r.status === 'approved', berlangsung: (r) => r.phase === 'berlangsung', pending: (r) => r.status === 'pending', rejected: (r) => r.status === 'rejected' };
  const list = rows.filter(FILT[f]).filter(match(q));
  const tog = (k) => setF(f === k ? 'semua' : k);
  const hp = type === 'pakai_hp';
  return (<>
    <div class={compact ? 'mb-2 flex flex-wrap gap-1.5' : 'mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4'}>
      <Stat label="Disetujui" value={n.approved} tone="text-success" active={f === 'approved'} onClick={() => tog('approved')} chip={compact} />
      <Stat label={hp ? 'Sedang pakai HP' : 'Sedang di luar'} value={n.berlangsung} tone={n.berlangsung ? 'text-info' : ''} active={f === 'berlangsung'} onClick={() => tog('berlangsung')} chip={compact} />
      <Stat label="Menunggu approval" value={n.pending} tone={n.pending ? 'text-warning' : ''} active={f === 'pending'} onClick={() => tog('pending')} chip={compact} />
      <Stat label="Ditolak" value={n.rejected} active={f === 'rejected'} onClick={() => tog('rejected')} chip={compact} />
    </div>
    <Card>
      <div class="text-xs text-base-content/60">{hp ? 'Izin memakai HP saat jam kerja' : 'Izin keluar area kerja (dinas luar)'} · {list.length} pengajuan</div>
      {list.length ? list.map((r) => (
        <div class="border-b border-base-300 py-2.5 last:border-0">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0"><b class="block truncate">{r.name}</b>
              <div class="truncate text-xs text-base-content/50">{r.nik} · {r.department || '–'} · {r.role_label} · {r.code}</div></div>
            <div class="flex shrink-0 flex-col items-end gap-1"><B map={REQ_ST} k={r.status} />{r.phase && <B map={PHASE} k={r.phase} />}</div>
          </div>
          <div class="mt-1 text-sm font-semibold">{hp ? `${hhmm(r.start)} – ${hhmm(r.end)}` : `Keluar ${hhmm(r.start)} · kembali ${hhmm(r.end)}`}</div>
          <div class="text-sm">{r.reason}</div>
          <div class="text-xs text-base-content/60">
            {r.status === 'pending'
              ? `Menunggu ${r.delegate ? `persetujuan akhir (wakil: ${r.delegate})` : r.approver || 'atasan'} · diajukan ${fmtDateTime(r.created_at)}`
              : r.decided_via === 'otomatis' ? 'Berlaku tanpa approval (Manager/HR)'
              : `${r.status === 'approved' ? 'Disetujui' : 'Ditolak'} ${r.decider || ''}${r.decided_at ? ` · ${fmtDateTime(r.decided_at)}` : ''}${r.note ? ` · "${r.note}"` : ''}`}
          </div>
        </div>
      )) : <Empty>Tidak ada pengajuan {hp ? 'izin pakai HP' : 'dinas luar'} di tanggal ini.</Empty>}
    </Card>
  </>);
}

// Tab Istirahat: karyawan yang belum, sedang, dan sudah istirahat, beserta telat tidaknya kembali.
// Data: lp_rekap (siapa yang hadir) + lp_exits (scan Istirahat keluar/kembali di tablet pintu).
const IST_TILE = [
  ['belum', 'Belum', 'bg-base-content/40', 'text-base-content'],
  ['sedang', 'Sedang', 'bg-info', 'text-info'],
  ['kembali', 'Kembali', 'bg-success', 'text-success'],
  ['telat', 'Telat', 'bg-warning', 'text-warning'],
];
const IST_GROUP = [['sedang', 'Sedang istirahat', 'bg-info'], ['belum', 'Belum istirahat', 'bg-base-content/40'], ['kembali', 'Sudah kembali', 'bg-success']];

function Istirahat({ rows, shifts, date, dept, q, today }) {
  const live = date === today;
  const [exits, err, reload] = useData(['lp', 'exits', date, dept], () => rpc('lp_exits', { p_date: date, p_dept: dept || null }),
    { refetchInterval: live ? 60_000 : false });
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!live) return; const h = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(h); }, [live]);
  const [f, setF] = useState('');
  if (err) return <ErrorBox error={err} onRetry={reload} />;
  if (!exits) return <Spinner />;

  const mins = (x) => Math.max(0, Math.floor(((x.back_at ? Date.parse(x.back_at) : live ? now : Date.parse(x.out_at)) - Date.parse(x.out_at)) / 60000));
  const lim = (x) => x.limit || 60;
  const limit = exits.length ? lim(exits[0]) : 60;
  const byNik = {};
  exits.filter((x) => x.kind === 'istirahat').forEach((x) => { (byNik[x.nik] = byNik[x.nik] || []).push(x); });
  const people = [];
  rows.forEach((r) => {
    const br = (byNik[r.nik] || []).sort((a, b) => Date.parse(a.out_at) - Date.parse(b.out_at));
    delete byNik[r.nik];
    if (!br.length && !(r.check_in && !r.check_out)) return;
    people.push({ r, br });
  });
  // Karyawan yang scan istirahat tapi tidak ada di rekap (mis. tanpa jadwal di bagian lain): tetap tampil.
  Object.values(byNik).forEach((br) => people.push({ r: { name: br[0].name, nik: br[0].nik, department: br[0].department, shift_name: br[0].shift }, br }));

  const items = people.map(({ r, br }) => {
    const last = br[br.length - 1];
    const tot = br.reduce((a, x) => a + mins(x), 0);
    const it = { r, last, tot, n: br.length };
    if (!last) { it.st = 'belum'; it.late = false; return it; }
    const m = mins(last), over = m - lim(last);
    if (!last.back_at) { it.st = 'sedang'; it.m = m; it.over = over; it.late = over > 0; }
    else { it.st = 'kembali'; it.m = m; it.over = Math.max(...br.map((x) => mins(x) - lim(x))); it.late = it.over > 0; }
    return it;
  }).filter((it) => match(q)(it.r));

  const n = {
    belum: items.filter((i) => i.st === 'belum').length,
    sedang: items.filter((i) => i.st === 'sedang').length,
    kembali: items.filter((i) => i.st === 'kembali').length,
    telat: items.filter((i) => i.late).length,
  };
  const sortIt = (a, b) => (b.late - a.late) || (a.st === 'sedang' ? Date.parse(a.last.out_at) - Date.parse(b.last.out_at)
    : a.st === 'kembali' ? Date.parse(b.last.back_at) - Date.parse(a.last.back_at) : a.r.name.localeCompare(b.r.name));
  const groups = f
    ? [['', '', '', items.filter((i) => (f === 'telat' ? i.late : i.st === f)).sort(sortIt)]]
    : IST_GROUP.map(([k, l, dot]) => [k, l, dot, items.filter((i) => i.st === k).sort(sortIt)]);
  const shown = groups.reduce((a, g) => a + g[3].length, 0);

  const right = (it) => {
    if (it.st === 'belum') return <Badge kind="badge-neutral">Belum istirahat</Badge>;
    if (it.st === 'sedang') return it.late ? <Badge kind="badge-error">Lewat waktu</Badge> : <Badge kind="badge-info">Sedang istirahat</Badge>;
    return it.late ? <Badge kind="badge-warning">Telat kembali</Badge> : <Badge kind="badge-success">Tepat waktu</Badge>;
  };
  const detail = (it) => {
    if (it.st === 'belum') return [`Masuk ${fmtTime(it.r.check_in)} · belum scan istirahat`, 'text-base-content/60'];
    const t = `${fmtTime(it.last.out_at)} – ${it.last.back_at ? fmtTime(it.last.back_at) : '…'} · ${it.m} mnt`;
    const extra = it.n > 1 ? ` · ${it.n}x istirahat, total ${it.tot} mnt` : '';
    if (it.st === 'sedang') return it.late ? [`${t} · lewat ${it.over} mnt${extra}`, 'font-semibold text-error'] : [`${t} · sisa ${-it.over} mnt${extra}`, 'text-base-content/70'];
    return it.late ? [`${t} · telat ${it.over} mnt${extra}`, 'font-semibold text-amber-700'] : [`${t}${extra}`, 'text-base-content/70'];
  };

  return (<>
    <div class="mb-2 grid grid-cols-4 gap-1.5">
      {IST_TILE.map(([k, l, dot, tone]) => (
        <button type="button" aria-pressed={f === k} onClick={() => setF(f === k ? '' : k)}
          class={`flex flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 ${f === k ? 'border-2 border-primary bg-primary/5' : 'border border-base-300 bg-base-100'}`}>
          <b class={`text-xl leading-tight ${n[k] ? tone : 'text-base-content/40'}`}>{n[k]}</b>
          <span class="flex items-center gap-1 text-[11px] text-base-content/70"><span class={`size-2 rounded-full ${dot}`} />{l}</span>
        </button>
      ))}
    </div>
    <Card>
      <div class="text-xs text-base-content/60">{f ? 'Filter aktif, ketuk kotak angka lagi untuk melihat semua' : `Jatah istirahat ${limit} menit · ketuk kotak angka untuk menyaring`} · {shown} orang</div>
      {groups.map(([k, l, dot, list]) => (<>
        {l && <div class="flex items-center gap-1.5 pb-0.5 pt-3 text-[11px] font-bold uppercase tracking-wide text-base-content/70"><span class={`size-2 rounded-full ${dot}`} />{l}<span class="font-medium normal-case text-base-content/50">· {list.length} orang</span></div>}
        {list.map((it) => {
          const [d, dc] = detail(it);
          return (
            <div class="flex items-start gap-2 border-b border-base-300 py-2 last:border-0">
              <Shift code={it.r.shift} shifts={shifts} />
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2"><b class="min-w-0 flex-1 truncate">{it.r.name}</b>{right(it)}</div>
                <div class="truncate text-xs text-base-content/50">{it.r.nik} · {it.r.department || '–'} · {shiftText(it.r)}</div>
                <div class={`text-xs ${dc}`}>{d}</div>
                {it.st === 'sedang' && <div class="mt-1 h-1 rounded bg-base-200"><div class={`h-1 rounded ${it.late ? 'bg-error' : 'bg-info'}`} style={{ width: `${Math.min(100, Math.round((it.m / lim(it.last)) * 100))}%` }} /></div>}
              </div>
            </div>
          );
        })}
        {!list.length && <p class="py-2 text-center text-xs text-base-content/50">{f ? 'Tidak ada data.' : k === 'sedang' ? 'Tidak ada yang sedang istirahat.' : k === 'belum' ? 'Semua yang hadir sudah istirahat.' : 'Belum ada yang kembali dari istirahat.'}</p>}
      </>))}
    </Card>
  </>);
}

// Tiap menu punya warna sendiri: tidak aktif = latar muda + ikon berwarna; aktif = gradasi penuh, teks putih.
const TABS = [
  ['absen', 'Absensi', ClipboardCheck, 'bg-blue-50 text-blue-700 border-blue-200', 'bg-gradient-to-br from-blue-600 to-blue-800 shadow-blue-700/40'],
  ['ist', 'Istirahat', Coffee, 'bg-amber-50 text-amber-700 border-amber-200', 'bg-gradient-to-br from-amber-500 to-amber-700 shadow-amber-700/40'],
  ['jadwal', 'Kesesuaian jadwal', CalendarCheck, 'bg-emerald-50 text-emerald-700 border-emerald-200', 'bg-gradient-to-br from-emerald-500 to-emerald-700 shadow-emerald-700/40'],
  ['hp', 'Izin HP', Smartphone, 'bg-violet-50 text-violet-700 border-violet-200', 'bg-gradient-to-br from-violet-500 to-violet-700 shadow-violet-700/40'],
  ['luar', 'Dinas luar', DoorOpen, 'bg-orange-50 text-orange-700 border-orange-200', 'bg-gradient-to-br from-orange-500 to-orange-700 shadow-orange-700/40'],
];

export default function LpPintu({ query = {} }) {
  const { profile: p, shifts } = useApp();
  const [date, setDate] = useState(p.today);
  const [dept, setDept] = useState('');
  const qtab = query.tab === 'istirahat' ? 'ist' : query.tab;
  const [tab, setTab] = useState(TABS.some(([k]) => k === qtab) ? qtab : 'absen');
  const [q, setQ] = useState('');
  const live = date === p.today;
  const [all, err, reload, , qr] = useData(['lp', 'rekap', date], () => rpc('lp_rekap', { p_date: date }), { refetchInterval: live ? 60_000 : false });
  const depts = useMemo(() => [...new Set((all || []).map((r) => r.department).filter(Boolean))].sort(), [all]);
  const rows = useMemo(() => (all || []).filter((r) => !dept || r.department === dept)
    .sort((a, b) => (a.department || '').localeCompare(b.department || '') || a.name.localeCompare(b.name)), [all, dept]);
  const ql = q.trim().toLowerCase();

  return (
    <>
      <Bar title="Rekap LP-PK" backTo={p.lp_pintu ? undefined : '/menu'}
        right={<button class="btn btn-ghost btn-sm btn-square" onClick={() => { reload(); }} aria-label="Muat ulang"><RefreshCw size={18} class={qr && qr.isFetching ? 'animate-spin' : ''} /></button>} />
      <Page>
        <div class="flex flex-wrap gap-2">
          <input type="date" class="input input-sm w-auto" value={date} onInput={(e) => e.target.value && setDate(e.target.value)} aria-label="Tanggal" />
          {!live && <button class="btn btn-sm btn-soft" onClick={() => setDate(p.today)}>Hari ini</button>}
          <select class="select select-sm w-auto" value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Bagian">
            <option value="">Semua bagian</option>
            {depts.map((d) => <option value={d}>{d}</option>)}
          </select>
        </div>
        <p class="my-1 text-sm text-base-content/60">{fmtDateLong(date)}{live ? ' · diperbarui otomatis tiap menit' : ''}</p>
        <label class="input input-sm mb-3 w-full"><Search size={16} class="opacity-50" />
          <input type="search" placeholder="Cari nama / NIK / bagian" value={q} onInput={(e) => setQ(e.target.value)} /></label>
        <div role="tablist" class="mb-3 grid grid-cols-5 gap-1.5">
          {TABS.map(([k, l, I, off, on]) => (
            <button role="tab" aria-selected={tab === k}
              class={`flex flex-col items-center justify-center gap-0.5 rounded-xl border px-0.5 py-2 text-[11px] transition ${tab === k ? `${on} scale-[1.03] border-transparent font-bold text-white shadow-md` : `${off} opacity-80 hover:opacity-100`}`}
              onClick={() => setTab(k)}>
              <I size={18} /><span class="leading-tight">{l}</span>
            </button>
          ))}
        </div>
        {(tab === 'absen' || tab === 'jadwal' || tab === 'ist') && <ErrorBox error={err} onRetry={reload} />}
        {tab === 'absen' && (all ? <Absensi rows={rows} shifts={shifts} q={ql} /> : !err && <Spinner />)}
        {tab === 'ist' && (all ? <Istirahat rows={rows} shifts={shifts} date={date} dept={dept} q={ql} today={p.today} /> : !err && <Spinner />)}
        {tab === 'jadwal' && (all ? <Kesesuaian rows={rows} shifts={shifts} q={ql} /> : !err && <Spinner />)}
        {tab === 'hp' && <Izin type="pakai_hp" date={date} dept={dept} q={ql} today={p.today} />}
        {tab === 'luar' && <Izin type="dinas_luar" date={date} dept={dept} q={ql} today={p.today} />}
        {p.lp_pintu && <p class="mt-2 text-xs text-base-content/50">Akun LP-PK hanya bisa melihat rekap. Izin pakai HP dan dinas luar diajukan karyawan di aplikasi lalu disetujui atasannya.</p>}
      </Page>
    </>
  );
}
