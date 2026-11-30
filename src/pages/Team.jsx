import { useState } from 'preact/hooks';
import { useApp } from '../app.jsx';
import { supabase, select } from '../lib/supabase.js';
import { fmtTime, fmtDateLong, teamOf } from '../lib/fmt.js';
import { Bar, Card, Pill, Shift, Spinner, ErrorBox, useLoad } from '../components/ui.jsx';

export default function Team() {
  const { profile: p, shifts } = useApp();
  const [date, setDate] = useState(p.today);
  const [data, err, reload] = useLoad(async () => {
    const [emps, sch, att] = await Promise.all([
      select(supabase.from('employees').select('id,name,department,role,supervisor_id').eq('active', true).order('department').order('name')),
      select(supabase.from('schedules').select('employee_id,shift_code').eq('work_date', date)),
      select(supabase.from('attendance').select('*').eq('work_date', date)),
    ]);
    const list = (p.is_admin ? emps : teamOf(emps, p.id));
    const sBy = Object.fromEntries(sch.map((s) => [s.employee_id, s.shift_code]));
    const aBy = Object.fromEntries(att.map((a) => [a.employee_id, a]));
    return list.map((e) => ({ ...e, code: sBy[e.id], att: aBy[e.id] }));
  }, [date]);

  const status = (e) => {
    const s = shifts[e.code];
    if (e.att && e.att.check_in) {
      if (e.att.check_out) return <Pill kind="p-ok">{fmtTime(e.att.check_in)}–{fmtTime(e.att.check_out)}</Pill>;
      return <Pill kind={e.att.late_minutes > 0 ? 'p-warn' : 'p-ok'}>Masuk {fmtTime(e.att.check_in)}{e.att.late_minutes > 0 ? ` · telat ${e.att.late_minutes}` : ''}</Pill>;
    }
    if (!s) return <Pill kind="p-muted">Tanpa jadwal</Pill>;
    if (!s.is_work) return <Pill kind="p-muted">{s.name}</Pill>;
    return <Pill kind="p-bad">Belum absen</Pill>;
  };

  const counts = data ? {
    hadir: data.filter((e) => e.att && e.att.check_in).length,
    jadwal: data.filter((e) => shifts[e.code] && shifts[e.code].is_work).length,
    telat: data.filter((e) => e.att && e.att.late_minutes > 0).length,
  } : null;

  return (
    <>
      <Bar title="Kehadiran tim" backTo="/menu" />
      <div class="pad">
        <input type="date" value={date} onInput={(e) => setDate(e.target.value)} aria-label="Tanggal" />
        <p class="muted">{fmtDateLong(date)}</p>
        <ErrorBox error={err} onRetry={reload} />
        {!data ? <Spinner /> : (<>
          <div class="stats">
            <div class="stat"><span class="muted">Hadir</span><b>{counts.hadir}/{counts.jadwal}</b></div>
            <div class="stat"><span class="muted">Telat</span><b>{counts.telat}</b></div>
          </div>
          <Card>
            <div class="list">
              {data.map((e) => (
                <div class="item">
                  <span><Shift code={e.code} shifts={shifts} /> <b>{e.name}</b><div class="muted xs">{e.department || ''}</div></span>
                  {status(e)}
                </div>
              ))}
            </div>
          </Card>
        </>)}
      </div>
    </>
  );
}
