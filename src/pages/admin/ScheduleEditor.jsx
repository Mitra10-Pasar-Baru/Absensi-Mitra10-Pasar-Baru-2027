import { useState } from 'preact/hooks';
import { Save, Send, Copy, Eraser, Clock, FileUp, Download, FileSpreadsheet } from 'lucide-preact';
import { useApp } from '../../app.jsx';
import { supabase, rpc, select, selectAll } from '../../lib/supabase.js';
import { refresh } from '../../lib/query.js';
import { fmtMonth, fmtDateTime, fmtDate, daysOfMonth, monthStart, addMonths, bagian } from '../../lib/fmt.js';
import { downloadTeamTemplate } from '../UploadSchedule.jsx';
import { Bar, MonthPicker, Spinner, ErrorBox, Badge, Shift, useData, toast, Page, Sheet } from '../../components/ui.jsx';
import ScheduleGrid from '../../components/ScheduleGrid.jsx';

// Sales dipecah per zona (ZONA 1–5, PROJECT); bagian lain tetap per bagian.
const groupOf = (e) => bagian(e.department, e.zone);
const TL = '__tl';

export default function ScheduleEditor() {
  const { profile: p, shifts } = useApp();
  const [month, setMonth] = useState(addMonths(monthStart(p.today), 1));
  const [dept, setDept] = useState('');
  const [brush, setBrush] = useState('P');
  const [dirty, setDirty] = useState({});
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(null); // { text, ok, label }
  const [ot, setOt] = useState(null); // { start, end } saat mengubah jam Lembur
  const canOT = ['team_leader', 'store_manager', 'hr', 'manager'].includes(p.role);
  const lb = shifts.LB;
  const hm = (t) => (t ? t.slice(0, 5).replace(':', '.') : '–');
  const days = daysOfMonth(month);
  const [tpl, setTpl] = useState(false);
  const [tplBusy, setTplBusy] = useState(false);
  const [info] = useData(['upload-info'], () => rpc('schedule_upload_info').catch(() => null), { staleTime: 0 });

  const [data, err, reload] = useData(['schedule', 'editor', month], async () => {
    const [all, sch, m, subs] = await Promise.all([
      select(supabase.from('employees').select('id,name,department,zone,role').eq('active', true).eq('lp_pintu', false).order('department').order('name')),
      selectAll(() => supabase.from('schedules').select('employee_id,work_date,shift_code').gte('work_date', month).lte('work_date', days[days.length - 1]).order('employee_id').order('work_date')),
      select(supabase.from('schedule_months').select('*').eq('month', month)),
      p.is_admin ? null : rpc('team_ids', { p_emp: p.id }),
    ]);
    // Team Leader hanya menyusun jadwal anggota timnya.
    const emps = (subs ? all.filter((e) => subs.includes(e.id)) : all).map((e) => {
      const group = groupOf(e);
      return { ...e, group, department: e.role === 'team_leader' ? `${group || '-'} · Team Leader` : group };
    }).sort((a, b) => (a.group || '').localeCompare(b.group || '', 'id', { numeric: true }) || a.name.localeCompare(b.name, 'id'));
    const cells = {};
    sch.forEach((s) => { cells[`${s.employee_id}|${s.work_date}`] = s.shift_code; });
    return { emps, cells, month: m[0] };
  }, { staleTime: 0, refetchOnWindowFocus: false });

  const nDirty = Object.keys(dirty).length;
  const changeMonth = (m) => {
    if (nDirty) return setAsk({ text: 'Perubahan belum disimpan dan akan hilang. Pindah bulan?', label: 'Pindah', ok: () => { setDirty({}); setMonth(m); } });
    setMonth(m);
  };

  if (!data) return <><Bar title="Susun jadwal" backTo="/menu" /><Page><ErrorBox error={err} onRetry={reload} /><Spinner /></Page></>;

  const depts = [...new Set(data.emps.map((e) => e.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
  const hasTL = data.emps.some((e) => e.role === 'team_leader');
  const emps = data.emps.filter((e) => !dept || (dept === TL ? e.role === 'team_leader' : e.group === dept));
  const cells = { ...data.cells, ...dirty };
  Object.keys(dirty).forEach((k) => { if (dirty[k] === null) delete cells[k]; });
  const published = data.month && data.month.status === 'published';

  const paint = (emp, d) => {
    const k = `${emp}|${d}`;
    const val = brush === '' ? null : brush;
    const next = { ...dirty };
    if (val === (data.cells[k] || null)) delete next[k]; else next[k] = val;
    setDirty(next);
  };
  const fillRow = (emp) => {
    const next = { ...dirty };
    days.forEach((d) => { const k = `${emp}|${d}`; if (!cells[k] && brush) next[k] = brush; });
    setDirty(next);
  };

  const doSave = async () => {
    setBusy(true);
    try {
      const items = Object.entries(dirty).map(([k, v]) => { const [employee_id, work_date] = k.split('|'); return { employee_id, work_date, shift_code: v }; });
      const n = await rpc('hr_set_schedules', { p_items: items });
      await reload(); setDirty({}); refresh('schedule', 'home', 'profile');
      toast(`${n} sel disimpan`);
    } catch (e) { toast(e.message, 'bad'); }
    setBusy(false);
  };
  const save = () => published
    ? setAsk({ text: 'Jadwal bulan ini sudah terbit. Perubahan akan terlihat oleh karyawan dan dicatat di audit log.', label: 'Simpan', ok: doSave })
    : doSave();
  const copy = async () => {
    if (nDirty) return toast('Simpan perubahan dulu', 'bad');
    setBusy(true);
    try { const n = await rpc('hr_copy_pattern', { p_month: month }); await reload(); toast(`${n} sel kosong diisi dari pola 4 minggu sebelumnya`); }
    catch (e) { toast(e.message, 'bad'); }
    setBusy(false);
  };
  const doPublish = async () => {
    setBusy(true);
    try { await rpc('hr_publish_month', { p_month: month }); await reload(); refresh('schedule'); toast('Jadwal diterbitkan'); }
    catch (e) { toast(e.message, 'bad'); }
    setBusy(false);
  };
  const publish = () => {
    if (nDirty) return toast('Simpan perubahan dulu', 'bad');
    const empty = data.emps.filter((e) => days.some((d) => !data.cells[`${e.id}|${d}`])).length;
    setAsk({
      text: `${empty ? `${empty} karyawan masih punya hari kosong. ` : ''}Setelah terbit, karyawan bisa melihat jadwal ${fmtMonth(month)} dan perubahan harus lewat pengajuan.`,
      label: 'Terbitkan', ok: doPublish,
    });
  };

  const saveOT = async () => {
    setBusy(true);
    try { await rpc('set_overtime_shift', { p_start: ot.start, p_end: ot.end }); refresh('profile'); setOt(null); toast('Jam shift Lembur disimpan'); }
    catch (e) { toast(e.message, 'bad'); }
    setBusy(false);
  };

  return (
    <>
      <Bar title="Susun jadwal" backTo="/menu" />
      <Page>
        <div class="mb-3 flex flex-wrap items-center gap-2">
          <MonthPicker value={month} onChange={changeMonth} fmt={fmtMonth} />
          {published ? <Badge kind="badge-success">Terbit {fmtDateTime(data.month.published_at)}</Badge> : <Badge kind="badge-warning">Draf</Badge>}
          {(depts.length > 1 || hasTL) && (
            <select class="select select-sm w-auto" value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Bagian">
              <option value="">Semua bagian</option>
              {hasTL && <option value={TL}>Team Leader</option>}
              {depts.map((d) => <option>{d}</option>)}
            </select>
          )}
          <span class="flex-1" />
          {p.is_admin && <button class="btn btn-sm btn-soft" onClick={copy} disabled={busy}><Copy size={16} /> Isi dari pola bulan lalu</button>}
          <button class="btn btn-sm btn-primary" onClick={save} disabled={busy || !nDirty}><Save size={16} /> Simpan{nDirty ? ` (${nDirty})` : ''}</button>
          {p.is_admin && <button class="btn btn-sm btn-success" onClick={publish} disabled={busy}><Send size={16} /> {published ? 'Terbitkan ulang' : 'Terbitkan'}</button>}
        </div>
        {info && (
          <div class="mb-3 rounded-box border-2 border-primary/60 bg-primary/5 p-3">
            <div class="flex items-center gap-2"><FileSpreadsheet size={20} class="text-primary" /><b>Template jadwal {fmtMonth(month)}</b></div>
            <p class="mt-1 text-xs text-base-content/60">Excel berisi {info.employees.length} karyawan lingkup Anda, jadwal yang sudah terisi, ketentuan shift, dan pilihan kode (▼). Bisa diunduh kapan saja.</p>
            <div class="mt-2 flex flex-wrap gap-2">
              <button class="btn btn-sm btn-primary" onClick={() => setTpl(true)}><Download size={16} /> Download template Excel</button>
              <a class="btn btn-sm btn-outline btn-primary" href="#/jadwal/upload"><FileUp size={16} /> Upload jadwal</a>
            </div>
            <div class={`mt-1.5 text-xs ${info.open ? 'text-success' : 'text-warning'}`}>{info.open ? `Upload dibuka sampai ${fmtDate(info.trial && !info.in_window ? info.trial_until : info.closes, { day: 'numeric', month: 'short' })} 23.59` : `Upload dibuka ${fmtDate(info.opens, { day: 'numeric', month: 'short' })} – ${fmtDate(info.closes, { day: 'numeric', month: 'short' })} (H-3 s/d H+3)`}</div>
          </div>
        )}
        <div class="mb-3 flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Pilih shift lalu ketuk sel">
          <span class="mr-1 text-xs text-base-content/60">Pilih shift, lalu ketuk sel:</span>
          {Object.values(shifts).map((s) => (
            <button class={`btn btn-xs rounded-full ${brush === s.code ? 'btn-primary btn-outline' : 'btn-ghost border-base-300'}`} onClick={() => setBrush(s.code)} role="radio" aria-checked={brush === s.code}>
              <Shift code={s.code} shifts={shifts} /> {s.name}
            </button>
          ))}
          <button class={`btn btn-xs rounded-full ${brush === '' ? 'btn-primary btn-outline' : 'btn-ghost border-base-300'}`} onClick={() => setBrush('')} role="radio" aria-checked={brush === ''}><Eraser size={14} /> Hapus</button>
        </div>
        {lb && (
          <div class="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <Clock size={16} class="text-orange-700" />
            <span>Jam shift <Shift code="LB" shifts={shifts} /> {lb.name}: <b>{hm(lb.start_time)}–{hm(lb.end_time)}</b></span>
            {canOT && <button class="btn btn-link btn-xs" onClick={() => setOt({ start: (lb.start_time || '').slice(0, 5), end: (lb.end_time || '').slice(0, 5) })}>Ubah jam lembur</button>}
          </div>
        )}
        <ScheduleGrid employees={emps} days={days} cells={cells} shifts={shifts} onCell={paint} today={p.today} dirty={dirty} />
        <details class="collapse collapse-arrow mt-2 border border-base-300 bg-base-100 text-sm">
          <summary class="collapse-title min-h-0 py-2">Isi cepat satu baris</summary>
          <div class="collapse-content">
            {emps.map((e) => <div class="flex items-center justify-between border-b border-base-300 py-1 last:border-0"><span>{e.name}</span><button class="btn btn-link btn-xs" onClick={() => fillRow(e.id)}>Isi hari kosong dengan {brush || '–'}</button></div>)}
          </div>
        </details>
        <p class="mt-2 text-xs text-base-content/50">Sel bergaris = belum disimpan. Jadwal draf hanya terlihat oleh Manager, HR, Store Manager, dan Team Leader untuk timnya. Setelah terbit, perubahan oleh karyawan harus lewat pengajuan dan approval atasan.</p>
        {tpl && info && (
          <Sheet title="Download template jadwal" onClose={() => setTpl(false)}>
            <div class="grid grid-cols-[90px_1fr] gap-2 text-sm">
              <span class="text-base-content/60">Bulan</span><b>{fmtMonth(month)}</b>
              <span class="text-base-content/60">Lingkup</span><b>{info.scope} ({info.employees.length} karyawan)</b>
              <span class="text-base-content/60">Isi awal</span><b>Jadwal yang sudah tersimpan</b>
            </div>
            <div class="mt-3 rounded-xl bg-base-200 p-3 text-xs text-base-content/70">Sheet 1: grid jadwal dengan pilihan kode (▼) dan hitungan per hari<br />Sheet 2: Ketentuan shift &amp; jam kerja</div>
            <div class="mt-3 flex flex-wrap gap-1.5">{Object.values(shifts).map((x) => <span class="inline-flex items-center gap-1 text-xs"><Shift code={x.code} shifts={shifts} />{x.name}</span>)}</div>
            <button class="btn btn-primary mt-4 w-full" disabled={tplBusy} onClick={async () => {
              setTplBusy(true);
              try { await downloadTeamTemplate({ month, p, info, shifts }); setTpl(false); } catch (e) { toast(`Template gagal dibuat: ${e.message}`, 'bad'); }
              setTplBusy(false);
            }}>{tplBusy ? <span class="loading loading-spinner loading-sm" /> : <Download size={18} />} Download Excel (.xlsx)</button>
            <p class="mt-2 text-center text-xs text-base-content/60">Setelah diisi, upload lewat tombol <b>Upload jadwal</b> saat periode dibuka.</p>
          </Sheet>
        )}
        {ot && (
          <Sheet title="Jam shift Lembur" onClose={() => setOt(null)}>
            <p class="text-sm text-base-content/70">Berlaku untuk semua karyawan yang dijadwalkan LB, langsung berlaku dan tercatat di audit log. Absen yang sudah tercatat tidak berubah.</p>
            <div class="mt-3 grid grid-cols-2 gap-3">
              <label class="text-sm">Mulai<input type="time" class="input input-sm mt-1 w-full" value={ot.start} onInput={(e) => setOt({ ...ot, start: e.target.value })} /></label>
              <label class="text-sm">Selesai<input type="time" class="input input-sm mt-1 w-full" value={ot.end} onInput={(e) => setOt({ ...ot, end: e.target.value })} /></label>
            </div>
            <div class="modal-action">
              <button class="btn" onClick={() => setOt(null)}>Batal</button>
              <button class="btn btn-primary" onClick={saveOT} disabled={busy || !ot.start || !ot.end}>Simpan</button>
            </div>
          </Sheet>
        )}
        {ask && (
          <Sheet title="Konfirmasi" onClose={() => setAsk(null)}>
            <p>{ask.text}</p>
            <div class="modal-action">
              <button class="btn" onClick={() => setAsk(null)}>Batal</button>
              <button class="btn btn-primary" onClick={() => { const f = ask.ok; setAsk(null); f(); }}>{ask.label}</button>
            </div>
          </Sheet>
        )}
      </Page>
    </>
  );
}
