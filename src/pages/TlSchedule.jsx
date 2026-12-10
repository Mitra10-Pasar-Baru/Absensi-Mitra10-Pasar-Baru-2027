import { useMemo, useRef, useState } from 'preact/hooks';
import { Download, Upload, CheckCircle2, AlertTriangle, Check, X, Clock } from 'lucide-preact';
import { useApp } from '../app.jsx';
import { supabase, rpc, select } from '../lib/supabase.js';
import { fmtDate, fmtMonth, fmtDateTime, daysOfMonth } from '../lib/fmt.js';
import { Bar, Card, Badge, Spinner, ErrorBox, useData, Page, Shift, toast } from '../components/ui.jsx';
import { refresh } from '../lib/query.js';
import { go } from '../lib/router.js';
import { buildTemplate, readXlsx, parseGrid, csvGrid } from '../lib/scheduleTemplate.js';

// Jadwal Team Leader: diajukan TL mana pun di kelompok (atasan langsung sama) -> atasan langsung -> Store Manager.

export const TL_STATUS = {
  menunggu_atasan: ['Menunggu atasan', 'badge-warning'], menunggu_sm: ['Menunggu SM', 'badge-warning'],
  disetujui: ['Disetujui · berlaku', 'badge-success'], ditolak: ['Ditolak', 'badge-error'], ditarik: ['Ditarik', 'badge-neutral'],
};
const StatusB = ({ s }) => { const [l, k] = TL_STATUS[s] || [s, 'badge-neutral']; return <Badge kind={k}>{l}</Badge>; };

function Step({ state, title, sub }) {
  const c = { ok: ['text-success', 'bg-success/15', <Check size={14} />], wait: ['text-warning', 'bg-warning/15', <Clock size={14} />],
    todo: ['text-base-content/50', 'bg-base-200', '○'], no: ['text-error', 'bg-error/15', <X size={14} />] }[state];
  return (
    <div class="flex items-start gap-2.5 py-1.5">
      <span class={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-bold ${c[1]} ${c[0]}`}>{c[2]}</span>
      <div><b class={`text-sm ${state === 'todo' ? '' : c[0]}`}>{title}</b>{sub && <div class="text-xs text-base-content/60">{sub}</div>}</div>
    </div>
  );
}

export function Timeline({ r }) {
  const smName = r.sm_by || 'Store Manager';
  const rej = r.status === 'ditolak';
  const rejAtMgr = rej && !r.mgr_at;
  return (
    <div>
      <Step state="ok" title="Diajukan" sub={`${r.submitted_by} · ${fmtDateTime(r.submitted_at)}${r.note ? ` · "${r.note}"` : ''}`} />
      {!r.sup_is_sm && (r.mgr_at
        ? <Step state="ok" title="Disetujui atasan langsung" sub={`${r.mgr_by} · ${fmtDateTime(r.mgr_at)}${r.mgr_note ? ` · "${r.mgr_note}"` : ''}`} />
        : rejAtMgr ? <Step state="no" title="Ditolak atasan langsung" sub={`${r.rejected_by} · ${fmtDateTime(r.rejected_at)}`} />
          : <Step state={r.status === 'menunggu_atasan' ? 'wait' : 'todo'} title="Menunggu atasan langsung" sub={r.sup && r.sup.name} />)}
      {!rejAtMgr && (r.sm_at
        ? <Step state="ok" title="Disetujui Store Manager" sub={`${r.sm_by} · ${fmtDateTime(r.sm_at)}${r.sm_note ? ` · "${r.sm_note}"` : ''}`} />
        : rej ? <Step state="no" title="Ditolak Store Manager" sub={`${r.rejected_by} · ${fmtDateTime(r.rejected_at)}`} />
          : <Step state={r.status === 'menunggu_sm' ? 'wait' : 'todo'} title="Menunggu Store Manager" sub={r.status === 'menunggu_sm' ? smName : null} />)}
      {r.status !== 'ditarik' && <Step state={r.status === 'disetujui' ? 'ok' : 'todo'} title="Berlaku" sub={r.status === 'disetujui' ? 'Jadwal sudah tampil di aplikasi TL' : 'Jadwal tampil setelah Store Manager setuju'} />}
      {rej && r.rejected_note && <div class="mt-1 rounded-lg bg-error/10 p-2.5 text-sm"><b>Catatan:</b> {r.rejected_note}</div>}
    </div>
  );
}

function Rows({ rows, shifts, limit = 5 }) {
  const [all, setAll] = useState(false);
  return (<>
    {(all ? rows : rows.slice(0, limit)).map((x) => {
      const days = Object.entries(x.days || {}).sort(([a], [b]) => (a < b ? -1 : 1));
      return (
        <div class="border-b border-base-200 py-2 text-sm last:border-0">
          <div class="flex justify-between gap-2"><b class="truncate">{x.name || x.nik}</b><span class="text-xs text-base-content/60">{x.department || x.dept || ''}</span></div>
          <div class="mt-1 flex flex-wrap gap-0.5">{days.slice(0, 10).map(([, c]) => <Shift code={c} shifts={shifts} />)}{days.length > 10 && <span class="text-xs text-base-content/50">+{days.length - 10}</span>}</div>
          {x.errors && x.errors.map((m) => <div class="text-xs text-error">{m}</div>)}
        </div>
      );
    })}
    {!all && rows.length > limit && <button class="btn btn-link btn-sm px-0" onClick={() => setAll(true)}>Lihat {rows.length - limit} lainnya</button>}
  </>);
}

// Ringkasan jumlah shift + hari dengan hanya 1 TL di shift kerja.
function Summary({ rows, shifts, month }) {
  const cnt = {}; const per = {};
  rows.forEach((x) => Object.entries(x.days || {}).forEach(([d, c]) => { cnt[c] = (cnt[c] || 0) + 1; per[`${d}|${c}`] = (per[`${d}|${c}`] || 0) + 1; }));
  const thin = rows.length >= 3 ? Object.entries(per).filter(([k, n]) => n === 1 && shifts[k.split('|')[1]] && shifts[k.split('|')[1]].is_work && k.split('|')[1] !== 'LB')
    .map(([k]) => k.split('|')).sort() : [];
  const show = ['P', 'S', 'M', 'L'].filter((c) => shifts[c]);
  return (<>
    <div class="mt-2 grid grid-cols-5 gap-1.5 text-center text-xs">
      <div class="rounded-lg bg-base-200 p-1.5"><b class="block text-base">{rows.length}</b>TL</div>
      {show.map((c) => <div class="rounded-lg bg-base-200 p-1.5"><b class="block text-base">{cnt[c] || 0}</b>{shifts[c].name}</div>)}
    </div>
    {thin.length > 0 && <div class="mt-2 rounded-lg bg-error/10 p-2 text-xs text-error"><AlertTriangle size={14} class="mr-1 inline" />
      {thin.slice(0, 3).map(([d, c]) => `Tgl ${Number(d.slice(8))}: hanya 1 TL shift ${shifts[c].name}`).join(' · ')}{thin.length > 3 ? ` · +${thin.length - 3} lainnya` : ''}</div>}
  </>);
}

export async function downloadTlRequest(r, shifts, me) {
  const settings = await select(supabase.from('settings').select('key,value')).catch(() => []);
  const have = {}; r.rows.forEach((x) => Object.entries(x.days || {}).forEach(([d, c]) => { have[`${x.id || x.nik}|${d}`] = c; }));
  const emps = r.rows.map((x) => ({ id: x.id || x.nik, nik: x.nik, name: x.name || x.nik, department: x.department, role_label: x.role_label || 'Team Leader' }));
  const hist = [`Diajukan ${r.submitted_by} ${fmtDateTime(r.submitted_at)}`, r.mgr_at && `Atasan: ${r.mgr_by} ${fmtDateTime(r.mgr_at)}`,
    r.sm_at && `SM: ${r.sm_by} ${fmtDateTime(r.sm_at)}`, r.rejected_at && `Ditolak ${r.rejected_by}: ${r.rejected_note}`].filter(Boolean).join(' · ');
  const days = daysOfMonth(r.month);
  const blob = await buildTemplate({ month: r.month, me, scope: `Kelompok TL · atasan ${r.sup ? r.sup.name : ''}`, emps, have, shifts, settings,
    info: { today: days[0] > new Date().toISOString().slice(0, 10) ? new Date().toISOString().slice(0, 10) : days[0], opens: days[0], closes: days[days.length - 1] },
    heading: `JADWAL TL DIAJUKAN · ${r.code} · ${fmtMonth(r.month).toUpperCase()}`,
    extra: [`Status: ${(TL_STATUS[r.status] || [r.status])[0]}`, hist] });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `Jadwal TL ${r.code} ${fmtMonth(r.month)}.xlsx`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// Tab "Jadwal TL" di halaman Upload jadwal (untuk Team Leader).
export function TlTab() {
  const { profile: p, shifts } = useApp();
  const [g, err, reload] = useData(['tl-group'], () => rpc('tl_group_info'), { staleTime: 0 });
  const [monthPick, setMonthPick] = useState(null);
  const [parsed, setParsed] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef();
  const codes = useMemo(() => Object.keys(shifts), [shifts]);
  if (!g) return <><ErrorBox error={err} onRetry={reload} />{!err && <Spinner />}</>;
  const w = g.window;
  const latestFor = (m) => g.requests.find((r) => r.month === m && r.status !== 'ditarik');
  const month = monthPick || (w.months || [w.month])[0];
  const cur = latestFor(month);
  const pending = cur && ['menunggu_atasan', 'menunggu_sm'].includes(cur.status);
  const canSubmit = (w.open && (w.months || []).includes(month) && !(cur && cur.status === 'disetujui')) || (cur && cur.status === 'ditolak');
  const info = { employees: g.tls, today: w.today, scope: 'kelompok TL Anda' };

  const download = async () => {
    setBusy(true);
    try {
      const days = daysOfMonth(month);
      const base = cur && cur.status !== 'ditarik' ? cur.rows : null;
      const have = {};
      if (base) base.forEach((x) => Object.entries(x.days || {}).forEach(([d, c]) => { have[`${x.id}|${d}`] = c; }));
      else {
        const sch = await select(supabase.from('schedules').select('employee_id,work_date,shift_code').in('employee_id', g.tls.map((t) => t.id))
          .gte('work_date', month).lte('work_date', days[days.length - 1])).catch(() => []);
        sch.forEach((x) => { have[`${x.employee_id}|${x.work_date}`] = x.shift_code; });
      }
      const settings = await select(supabase.from('settings').select('key,value')).catch(() => []);
      const blob = await buildTemplate({ month, me: p, scope: `Kelompok TL · atasan ${g.sup.name}`, emps: g.tls, have, shifts, settings, info: w,
        heading: `TEMPLATE JADWAL TL · ${fmtMonth(month).toUpperCase()}` });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `Template jadwal TL ${fmtMonth(month)}.xlsx`;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e2) { toast(`Template gagal dibuat: ${e2.message}`, 'bad'); }
    setBusy(false);
  };
  const onFile = async (e) => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    try {
      const grid = /\.xlsx$/i.test(f.name) ? await readXlsx(f) : csvGrid(await f.text());
      const res = parseGrid(grid, info, month, codes);
      // Jadwal TL: tanggal lewat tetap ikut diajukan (tidak diterapkan ke hari yang sudah lewat saat disetujui).
      setParsed({ ...res, name: f.name });
    } catch (e2) { toast(`File tidak bisa dibaca: ${e2.message}`, 'bad'); }
    e.target.value = '';
  };
  const good = parsed ? parsed.rows.filter((r) => !r.errors.length) : [];
  const bad = parsed ? parsed.rows.filter((r) => r.errors.length) : [];
  const submit = async () => {
    setBusy(true);
    try {
      const id = await rpc('tl_schedule_submit', { p_month: month, p_rows: good.map((r) => ({ nik: r.nik, days: r.days })), p_note: note });
      toast(`Jadwal TL diajukan ke ${g.sup.name}`); setParsed(null); setNote(''); await reload(); refresh('tl-pending');
      go(`/jadwal-tl/${id}`);
    } catch (e2) { toast(e2.message, 'bad'); }
    setBusy(false);
  };
  const withdraw = async () => {
    setBusy(true);
    try { await rpc('tl_schedule_withdraw', { p_id: cur.id }); toast('Pengajuan ditarik'); await reload(); } catch (e2) { toast(e2.message, 'bad'); }
    setBusy(false);
  };
  const Num = ({ n }) => <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-extrabold text-primary-content">{n}</span>;

  return (<>
    <Card class="mb-3">
      <div class="text-xs font-bold tracking-wide text-base-content/60">KELOMPOK TL · ATASAN {g.sup.name.toUpperCase()}</div>
      <p class="mt-1 text-sm">Jadwal {g.tls.length} Team Leader diajukan oleh <b>salah satu TL</b> di kelompok ini, lalu disetujui <b>{g.sup.name} ({g.sup.role_label})</b>{g.sup.role_label !== 'Store Manager' && <> dan <b>{g.sm || 'Store Manager'} (Store Manager)</b></>}. Berlaku setelah Store Manager menyetujui.</p>
      {(w.months || []).length > 1 && <div class="mt-2 flex items-center gap-2 text-sm">Bulan: {w.months.map((m) => <button class={`btn btn-xs ${m === month ? 'btn-primary' : 'btn-ghost'}`} onClick={() => { setMonthPick(m); setParsed(null); }}>{fmtMonth(m)}</button>)}</div>}
    </Card>

    {cur ? (
      <Card class="mb-3">
        <div class="flex items-center justify-between"><b>{cur.code} · {fmtMonth(cur.month)}</b><StatusB s={cur.status} /></div>
        <div class="text-xs text-base-content/60">{cur.rows.length} TL · diajukan {cur.submitted_by}</div>
        <div class="mt-2"><Timeline r={cur} /></div>
        <div class="mt-2 flex flex-wrap gap-2">
          <a class="btn btn-sm btn-soft" href={`#/jadwal-tl/${cur.id}`}>Lihat detail</a>
          <button class="btn btn-sm btn-outline btn-primary" onClick={() => downloadTlRequest(cur, shifts, p).catch((e2) => toast(e2.message, 'bad'))}><Download size={14} /> Download jadwal yang diajukan</button>
          {pending && <button class="btn btn-sm btn-ghost text-error" disabled={busy} onClick={withdraw}>Tarik pengajuan</button>}
        </div>
      </Card>
    ) : <div class={`mb-3 rounded-box border p-3 text-sm ${w.open ? 'border-success/40 bg-success/10' : 'border-base-300 bg-base-100'}`}>
      {w.open ? <><b class="text-success">● Pengajuan dibuka</b> · {fmtMonth(month)}. Belum ada pengajuan.</> : <>Pengajuan jadwal TL {fmtMonth(w.month)} dibuka <b>{fmtDate(w.opens, { day: 'numeric', month: 'short' })} – {fmtDate(w.closes, { day: 'numeric', month: 'short' })}</b>.</>}
    </div>}

    {canSubmit && (<>
      <Card class="mb-3">
        <div class="flex items-center gap-2"><Num n={1} /><b>Download template Jadwal TL</b></div>
        <p class="ml-8 mt-1 text-xs text-base-content/60">Berisi {g.tls.length} TL di kelompok ini{cur && cur.status === 'ditolak' ? ' dan isi pengajuan yang ditolak' : ''} + ketentuan shift. Sepakati dulu bersama TL lain.</p>
        <button class="btn btn-sm btn-outline btn-primary ml-8 mt-2" disabled={busy} onClick={download}><Download size={16} /> Download template Excel</button>
      </Card>
      <Card class="mb-3">
        <div class="flex items-center gap-2"><Num n={2} /><b>{cur && cur.status === 'ditolak' ? 'Perbaiki & ajukan ulang' : pending ? 'Ganti pengajuan' : 'Upload & ajukan'}</b></div>
        <input ref={fileRef} type="file" accept=".xlsx,.csv" class="hidden" onChange={onFile} />
        <button onClick={() => fileRef.current && fileRef.current.click()} class="ml-8 mt-2 flex w-[calc(100%-2rem)] flex-col items-center rounded-xl border-2 border-dashed border-primary/40 bg-primary/5 p-4 text-primary">
          <Upload size={22} /><b class="text-sm">Pilih file Excel (.xlsx)</b>
          {pending && <span class="text-xs text-base-content/60">Pengajuan yang sedang menunggu akan diganti</span>}
        </button>
      </Card>
    </>)}

    {parsed && (
      <Card class="mb-3">
        <b>Periksa: {parsed.name}</b>
        {parsed.fileErrors.map((m) => <div role="alert" class="alert alert-warning alert-soft mt-2 text-sm">{m}</div>)}
        <Summary rows={good} shifts={shifts} month={month} />
        {bad.length > 0 && <div role="alert" class="alert alert-error alert-soft mt-2 text-sm">{bad.length} baris perlu diperbaiki dan tidak ikut diajukan.</div>}
        <div class="mt-2"><Rows rows={[...bad, ...good]} shifts={shifts} /></div>
        <label class="mt-2 block text-sm font-semibold">Catatan untuk atasan (opsional)
          <textarea class="textarea mt-1 w-full" rows="2" value={note} onInput={(e) => setNote(e.target.value)} placeholder="Mis. sudah disepakati semua TL" /></label>
        <div class="mt-3 flex gap-2">
          <button class="btn btn-outline btn-primary flex-1" onClick={() => fileRef.current && fileRef.current.click()}>Upload ulang</button>
          <button class="btn btn-primary flex-[1.6]" disabled={busy || !good.length} onClick={submit}>{busy && <span class="loading loading-spinner loading-sm" />}Ajukan ke {g.sup.name.split(' ')[0]} ({g.sup.role_label})</button>
        </div>
      </Card>
    )}
  </>);
}

// Halaman detail pengajuan (TL kelompok, atasan langsung, Store Manager).
export default function TlRequestPage({ params }) {
  const { profile: p, shifts } = useApp();
  const [r, err, reload] = useData(['tl-req', params.id], () => rpc('tl_schedule_get', { p_id: Number(params.id) }), { staleTime: 0 });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const back = p.role === 'team_leader' && !(r && r.can_decide) ? '/jadwal/upload' : '/approval';
  if (!r) return <><Bar title="Jadwal TL" backTo={back} /><Page><ErrorBox error={err} onRetry={reload} />{!err && <Spinner />}</Page></>;
  const decide = async (ok) => {
    if (!ok && !note.trim()) { toast('Isi catatan alasan penolakan', 'bad'); return; }
    setBusy(true);
    try {
      const st = await rpc('tl_schedule_decide', { p_id: r.id, p_ok: ok, p_note: note });
      toast(st === 'disetujui' ? 'Disetujui · jadwal TL sudah berlaku' : st === 'menunggu_sm' ? 'Disetujui · diteruskan ke Store Manager' : 'Pengajuan ditolak');
      refresh('tl-pending', 'tl-group', 'schedule'); setNote(''); await reload();
    } catch (e2) { toast(e2.message, 'bad'); }
    setBusy(false);
  };
  const final = r.status === 'menunggu_sm' || (r.status === 'menunggu_atasan' && p.role === 'store_manager');
  return (
    <>
      <Bar title={`Jadwal TL · ${fmtMonth(r.month)}`} backTo={back} />
      <Page>
        <Card class={`mb-3 ${r.can_decide ? 'border-l-4 border-l-warning' : ''}`}>
          <div class="flex items-center justify-between gap-2"><b>{r.code} · Kelompok atasan {r.sup && r.sup.name}</b><StatusB s={r.status} /></div>
          <Summary rows={r.rows} shifts={shifts} month={r.month} />
          <div class="mt-2"><Timeline r={r} /></div>
        </Card>
        <Card class="mb-3"><b class="text-sm">Isi pengajuan</b><Rows rows={r.rows} shifts={shifts} limit={8} /></Card>
        <button class="btn btn-outline btn-primary mb-3 w-full" onClick={() => downloadTlRequest(r, shifts, p).catch((e2) => toast(e2.message, 'bad'))}><Download size={16} /> Download jadwal yang diajukan (Excel)</button>
        {r.can_decide && (<>
          <Card class="mb-3"><label class="text-sm font-semibold">Catatan
            <textarea class="textarea mt-1 w-full" rows="2" value={note} onInput={(e) => setNote(e.target.value)} placeholder="Wajib diisi bila menolak" /></label></Card>
          <div class="flex gap-2">
            <button class="btn btn-outline btn-error flex-1" disabled={busy} onClick={() => decide(false)}>Tolak</button>
            <button class="btn btn-success flex-[1.8]" disabled={busy} onClick={() => decide(true)}>{busy && <span class="loading loading-spinner loading-sm" />}{final ? 'Setujui & berlakukan' : 'Setujui & teruskan ke SM'}</button>
          </div>
        </>)}
        {r.status === 'disetujui' && <div class="mt-2 flex items-center gap-2 text-sm text-success"><CheckCircle2 size={18} /> Jadwal sudah berlaku di aplikasi para TL.</div>}
      </Page>
    </>
  );
}

// Daftar pengajuan jadwal TL yang menunggu keputusan saya (dipakai di halaman Approval).
export function TlPendingList() {
  const [list] = useData(['tl-pending'], () => rpc('tl_schedule_pending'), { refetchInterval: 60_000 });
  if (!list || !list.length) return null;
  return (
    <Card class="mt-3">
      <b>Jadwal Team Leader menunggu Anda</b>
      {list.map((r) => (
        <a href={`#/jadwal-tl/${r.id}`} class="flex items-center justify-between gap-2 border-b border-base-200 py-2.5 last:border-0">
          <div class="min-w-0"><b class="block truncate">Jadwal TL · {fmtMonth(r.month)} · {r.rows.length} TL</b>
            <div class="truncate text-xs text-base-content/60">{r.code} · diajukan {r.submitted_by}{r.mgr_at ? ` · disetujui ${r.mgr_by}` : ''}</div></div>
          <span class="badge badge-soft badge-primary">Buka</span>
        </a>
      ))}
    </Card>
  );
}
