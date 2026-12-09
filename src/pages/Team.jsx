import { useState } from 'preact/hooks';
import { useApp } from '../app.jsx';
import { supabase, select } from '../lib/supabase.js';
import { fmtTime, fmtDateLong, teamOf } from '../lib/fmt.js';
import { Bar, Card, Badge, Shift, Spinner, ErrorBox, useData, Row, Page } from '../components/ui.jsx';

export default function Team() {
  const { profile: p, shifts } = useApp();
  const [date, setDate] = useState(p.today);
  const [data, err, reload] = useData(['team', date], async () => {
    const [emps, sch, att] = await Promise.all([
      select(supabase.from('employees').select('id,name,department,role,supervisor_id').eq('active', true).eq('lp_pintu', false).order('department').order('name')),
      select(supabase.from('schedules').select('employee_id,shift_code').eq('work_date', date)),
      select(supabase.from('attendance').select('*').eq('work_date', date)),
    ]);
    const sBy = Object.fromEntries(sch.map((s) => [s.employee_id, s.shift_code]));
    const aBy = Object.fromEntries(att.map((a) => [a.employee_id, a]));
    return (p.is_admin ? emps : teamOf(emps, p)).map((e) => ({ ...e, code: sBy[e.id], att: aBy[e.id] }));
  }, { refetchInterval: 60_000 });

  const status = (e) => {
    const s = shifts[e.code];
    if (e.att && e.att.check_in) {
      if (e.att.check_out) return <Badge kind="badge-success">{fmtTime(e.att.check_in)}–{fmtTime(e.att.check_out)}</Badge>;
      return <Badge kind={e.att.late_minutes > 0 ? 'badge-warning' : 'badge-success'}>Masuk {fmtTime(e.att.check_in)}{e.att.late_minutes > 0 ? ` · telat ${e.att.late_minutes}` : ''}</Badge>;
    }
    if (!s) return <Badge kind="badge-neutral">Tanpa jadwal</Badge>;
    if (!s.is_work) return <Badge kind="badge-neutral">{s.name}</Badge>;
    return <Badge kind="badge-error">Belum absen</Badge>;
  };

  const n = data ? {
    hadir: data.filter((e) => e.att && e.att.check_in).length,
    jadwal: data.filter((e) => shifts[e.code] && shifts[e.code].is_work).length,
    telat: data.filter((e) => e.att && e.att.late_minutes > 0).length,
  } : null;

  return (
    <>
      <Bar title="Kehadiran tim" backTo="/menu" />
      <Page>
        <input type="date" class="input w-full sm:w-auto" value={date} onInput={(e) => setDate(e.target.value)} aria-label="Tanggal" />
        <p class="my-1 text-sm text-base-content/60">{fmtDateLong(date)}</p>
        <ErrorBox error={err} onRetry={reload} />
        {!data ? <Spinner /> : (<>
          <div class="stats mb-3 w-full border border-base-300 bg-base-100">
            <div class="stat py-3"><div class="stat-title">Hadir</div><div class="stat-value text-2xl">{n.hadir}/{n.jadwal}</div></div>
            <div class="stat py-3"><div class="stat-title">Telat</div><div class={`stat-value text-2xl ${n.telat ? 'text-warning' : ''}`}>{n.telat}</div></div>
          </div>
          <Card>
            {data.map((e) => (
              <Row right={status(e)}>
                <div class="flex items-center gap-2"><Shift code={e.code} shifts={shifts} /><div><b>{e.name}</b><div class="text-xs text-base-content/50">{e.department || ''}</div></div></div>
              </Row>
            ))}
          </Card>
        </>)}
      </Page>
    </>
  );
}
