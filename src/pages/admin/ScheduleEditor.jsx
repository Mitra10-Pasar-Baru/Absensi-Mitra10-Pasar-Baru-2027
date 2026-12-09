import { useState } from 'preact/hooks';
import { Save, Send, Copy, Eraser } from 'lucide-preact';
import { useApp } from '../../app.jsx';
import { supabase, rpc, select } from '../../lib/supabase.js';
import { refresh } from '../../lib/query.js';
import { fmtMonth, fmtDateTime, daysOfMonth, monthStart, addMonths } from '../../lib/fmt.js';
import { Bar, MonthPicker, Spinner, ErrorBox, Badge, Shift, useData, toast, Page, Sheet } from '../../components/ui.jsx';
import ScheduleGrid from '../../components/ScheduleGrid.jsx';

// Sales dipecah per zona (ZONA 1–5, PROJECT); bagian lain tetap per bagian.
const groupOf = (e) => (e.department === 'Sales' ? `Sales · ${e.zone || 'tanpa zona'}` : e.department);
const TL = '__tl';

export default function ScheduleEditor() {
  const { profile: p, shifts } = useApp();
  const [month, setMonth] = useState(addMonths(monthStart(p.today), 1));
  const [dept, setDept] = useState('');
  const [brush, setBrush] = useState('P');
  const [dirty, setDirty] = useState({});
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(null); // { text, ok, label }
  const days = daysOfMonth(month);

  const [data, err, reload] = useData(['schedule', 'editor', month], async () => {
    const [all, sch, m, subs] = await Promise.all([
      select(supabase.from('employees').select('id,name,department,zone,role').eq('active', true).eq('lp_pintu', false).order('department').order('name')),
      select(supabase.from('schedules').select('employee_id,work_date,shift_code').gte('work_date', month).lte('work_date', days[days.length - 1]).limit(10000)),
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
        <div class="mb-3 flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Pilih shift lalu ketuk sel">
          <span class="mr-1 text-xs text-base-content/60">Pilih shift, lalu ketuk sel:</span>
          {Object.values(shifts).map((s) => (
            <button class={`btn btn-xs rounded-full ${brush === s.code ? 'btn-primary btn-outline' : 'btn-ghost border-base-300'}`} onClick={() => setBrush(s.code)} role="radio" aria-checked={brush === s.code}>
              <Shift code={s.code} shifts={shifts} /> {s.name}
            </button>
          ))}
          <button class={`btn btn-xs rounded-full ${brush === '' ? 'btn-primary btn-outline' : 'btn-ghost border-base-300'}`} onClick={() => setBrush('')} role="radio" aria-checked={brush === ''}><Eraser size={14} /> Hapus</button>
        </div>
        <ScheduleGrid employees={emps} days={days} cells={cells} shifts={shifts} onCell={paint} today={p.today} dirty={dirty} />
        <details class="collapse collapse-arrow mt-2 border border-base-300 bg-base-100 text-sm">
          <summary class="collapse-title min-h-0 py-2">Isi cepat satu baris</summary>
          <div class="collapse-content">
            {emps.map((e) => <div class="flex items-center justify-between border-b border-base-300 py-1 last:border-0"><span>{e.name}</span><button class="btn btn-link btn-xs" onClick={() => fillRow(e.id)}>Isi hari kosong dengan {brush || '–'}</button></div>)}
          </div>
        </details>
        <p class="mt-2 text-xs text-base-content/50">Sel bergaris = belum disimpan. Jadwal draf hanya terlihat oleh Manager, HR, Store Manager, dan Team Leader untuk timnya. Setelah terbit, perubahan oleh karyawan harus lewat pengajuan dan approval atasan.</p>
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
