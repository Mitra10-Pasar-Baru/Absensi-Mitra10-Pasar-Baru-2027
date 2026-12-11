import { useMemo, useState } from 'preact/hooks';
import { RefreshCw, Search, Smartphone, DoorOpen, ClipboardCheck, CalendarCheck } from 'lucide-preact';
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

// Tiap menu punya warna sendiri: tidak aktif = latar muda + ikon berwarna; aktif = gradasi penuh, teks putih.
const TABS = [
  ['absen', 'Absensi', ClipboardCheck, 'bg-blue-50 text-blue-700 border-blue-200', 'bg-gradient-to-br from-blue-600 to-blue-800 shadow-blue-700/40'],
  ['jadwal', 'Kesesuaian jadwal', CalendarCheck, 'bg-emerald-50 text-emerald-700 border-emerald-200', 'bg-gradient-to-br from-emerald-500 to-emerald-700 shadow-emerald-700/40'],
  ['hp', 'Izin HP', Smartphone, 'bg-violet-50 text-violet-700 border-violet-200', 'bg-gradient-to-br from-violet-500 to-violet-700 shadow-violet-700/40'],
  ['luar', 'Dinas luar', DoorOpen, 'bg-orange-50 text-orange-700 border-orange-200', 'bg-gradient-to-br from-orange-500 to-orange-700 shadow-orange-700/40'],
];

export default function LpPintu({ query = {} }) {
  const { profile: p, shifts } = useApp();
  const [date, setDate] = useState(p.today);
  const [dept, setDept] = useState('');
  const [tab, setTab] = useState(TABS.some(([k]) => k === query.tab) ? query.tab : 'absen');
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
        <div role="tablist" class="mb-3 grid grid-cols-4 gap-2">
          {TABS.map(([k, l, I, off, on]) => (
            <button role="tab" aria-selected={tab === k}
              class={`flex flex-col items-center justify-center gap-0.5 rounded-xl border px-1 py-2 text-xs transition ${tab === k ? `${on} scale-[1.03] border-transparent font-bold text-white shadow-md` : `${off} opacity-80 hover:opacity-100`}`}
              onClick={() => setTab(k)}>
              <I size={18} /><span class="leading-tight">{l}</span>
            </button>
          ))}
        </div>
        {(tab === 'absen' || tab === 'jadwal') && <ErrorBox error={err} onRetry={reload} />}
        {tab === 'absen' && (all ? <Absensi rows={rows} shifts={shifts} q={ql} /> : !err && <Spinner />)}
        {tab === 'jadwal' && (all ? <Kesesuaian rows={rows} shifts={shifts} q={ql} /> : !err && <Spinner />)}
        {tab === 'hp' && <Izin type="pakai_hp" date={date} dept={dept} q={ql} today={p.today} />}
        {tab === 'luar' && <Izin type="dinas_luar" date={date} dept={dept} q={ql} today={p.today} />}
        {p.lp_pintu && <p class="mt-2 text-xs text-base-content/50">Akun LP-PK hanya bisa melihat rekap. Izin pakai HP dan dinas luar diajukan karyawan di aplikasi lalu disetujui atasannya.</p>}
      </Page>
    </>
  );
}
