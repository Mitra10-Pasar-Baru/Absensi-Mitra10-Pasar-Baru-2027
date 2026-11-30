import { useState } from 'preact/hooks';
import { useApp } from '../../app.jsx';
import { supabase, rpc, select } from '../../lib/supabase.js';
import { fmtMonth, fmtDateTime, daysOfMonth, monthStart, addMonths } from '../../lib/fmt.js';
import { Bar, MonthPicker, Spinner, ErrorBox, Pill, Shift, useLoad, toast } from '../../components/ui.jsx';
import ScheduleGrid from '../../components/ScheduleGrid.jsx';

export default function ScheduleEditor() {
  const { profile: p, shifts } = useApp();
  const [month, setMonth] = useState(addMonths(monthStart(p.today), 1));
  const [dept, setDept] = useState('');
  const [brush, setBrush] = useState('P');
  const [dirty, setDirty] = useState({});
  const [busy, setBusy] = useState(false);
  const days = daysOfMonth(month);

  const [data, err, reload] = useLoad(async () => {
    const [emps, sch, m] = await Promise.all([
      select(supabase.from('employees').select('id,name,department,role').eq('active', true).order('department').order('name')),
      select(supabase.from('schedules').select('employee_id,work_date,shift_code').gte('work_date', month).lte('work_date', days[days.length - 1]).limit(10000)),
      select(supabase.from('schedule_months').select('*').eq('month', month)),
    ]);
    const cells = {};
    sch.forEach((s) => { cells[`${s.employee_id}|${s.work_date}`] = s.shift_code; });
    setDirty({});
    return { emps, cells, month: m[0] };
  }, [month]);

  const changeMonth = (m) => {
    if (Object.keys(dirty).length && !confirm('Perubahan belum disimpan. Pindah bulan?')) return;
    setMonth(m);
  };

  if (!data) return <><Bar title="Susun jadwal" backTo="/menu" /><div class="pad"><ErrorBox error={err} onRetry={reload} /><Spinner /></div></>;

  const depts = [...new Set(data.emps.map((e) => e.department).filter(Boolean))].sort();
  const emps = data.emps.filter((e) => !dept || e.department === dept);
  const cells = { ...data.cells, ...dirty };
  Object.keys(dirty).forEach((k) => { if (dirty[k] === null) delete cells[k]; });
  const published = data.month && data.month.status === 'published';
  const nDirty = Object.keys(dirty).length;

  const paint = (emp, d) => {
    const k = `${emp}|${d}`;
    const val = brush === '' ? null : brush;
    const orig = data.cells[k] || null;
    const next = { ...dirty };
    if (val === orig) delete next[k]; else next[k] = val;
    setDirty(next);
  };
  const fillRow = (emp) => {
    const next = { ...dirty };
    days.forEach((d) => { const k = `${emp}|${d}`; if (!cells[k] && brush) next[k] = brush; });
    setDirty(next);
  };

  const save = async () => {
    if (published && !confirm('Jadwal bulan ini sudah terbit. Perubahan akan dicatat di audit log. Simpan?')) return;
    setBusy(true);
    try {
      const items = Object.entries(dirty).map(([k, v]) => { const [employee_id, work_date] = k.split('|'); return { employee_id, work_date, shift_code: v }; });
      const n = await rpc('hr_set_schedules', { p_items: items });
      Object.entries(dirty).forEach(([k, v]) => { if (v === null) delete data.cells[k]; else data.cells[k] = v; });
      setDirty({}); toast(`${n} sel disimpan`); reload();
    } catch (e) { toast(e.message, 'bad'); }
    setBusy(false);
  };
  const copy = async () => {
    if (nDirty) return toast('Simpan perubahan dulu', 'bad');
    setBusy(true);
    try { const n = await rpc('hr_copy_pattern', { p_month: month }); toast(`${n} sel kosong diisi dari pola 4 minggu sebelumnya`); reload(); }
    catch (e) { toast(e.message, 'bad'); }
    setBusy(false);
  };
  const publish = async () => {
    if (nDirty) return toast('Simpan perubahan dulu', 'bad');
    const empty = data.emps.filter((e) => days.some((d) => !data.cells[`${e.id}|${d}`])).length;
    if (!confirm(`${empty ? `${empty} karyawan masih punya hari kosong. ` : ''}Terbitkan jadwal ${fmtMonth(month)}? Setelah terbit, karyawan bisa melihatnya dan perubahan harus lewat pengajuan.`)) return;
    setBusy(true);
    try { await rpc('hr_publish_month', { p_month: month }); toast('Jadwal diterbitkan'); reload(); }
    catch (e) { toast(e.message, 'bad'); }
    setBusy(false);
  };

  return (
    <>
      <Bar title="Susun jadwal" backTo="/menu" />
      <div class="pad">
        <div class="toolbar">
          <MonthPicker value={month} onChange={changeMonth} fmt={fmtMonth} />
          {published ? <Pill kind="p-ok">Terbit {fmtDateTime(data.month.published_at)}</Pill> : <Pill kind="p-warn">Draf</Pill>}
          {depts.length > 1 && (
            <select value={dept} onChange={(e) => setDept(e.target.value)} style="width:auto" aria-label="Bagian">
              <option value="">Semua bagian</option>{depts.map((d) => <option>{d}</option>)}
            </select>
          )}
          <span class="grow" />
          <button class="btn ghost sm" onClick={copy} disabled={busy}>Isi dari pola bulan lalu</button>
          <button class="btn sm" onClick={save} disabled={busy || !nDirty}>Simpan{nDirty ? ` (${nDirty})` : ''}</button>
          <button class="btn ok sm" onClick={publish} disabled={busy}>{published ? 'Terbitkan ulang' : 'Terbitkan'}</button>
        </div>
        <div class="brushes" role="radiogroup" aria-label="Pilih shift lalu ketuk sel">
          <span class="muted xs">Pilih shift, lalu ketuk sel:</span>
          {Object.values(shifts).map((s) => (
            <button class={brush === s.code ? 'on' : ''} onClick={() => setBrush(s.code)} role="radio" aria-checked={brush === s.code}>
              <Shift code={s.code} shifts={shifts} /> {s.name}
            </button>
          ))}
          <button class={brush === '' ? 'on' : ''} onClick={() => setBrush('')} role="radio" aria-checked={brush === ''}>Hapus</button>
        </div>
        <ScheduleGrid employees={emps} days={days} cells={cells} shifts={shifts} onCell={paint} today={p.today} dirty={dirty} />
        <details class="muted xs" style="margin-top:8px">
          <summary>Isi cepat satu baris</summary>
          <div class="list">{emps.map((e) => <div class="item"><span>{e.name}</span><button class="link" onClick={() => fillRow(e.id)}>Isi hari kosong dengan {brush || '–'}</button></div>)}</div>
        </details>
        <p class="muted xs">Sel bergaris = belum disimpan. Jadwal draf hanya terlihat oleh HR & Store Manager. Setelah terbit, perubahan oleh karyawan harus lewat pengajuan dan approval atasan.</p>
      </div>
    </>
  );
}
