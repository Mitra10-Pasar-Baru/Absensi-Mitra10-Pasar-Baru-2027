import { useState } from 'preact/hooks';
import { useApp } from '../app.jsx';
import { supabase, select } from '../lib/supabase.js';
import { fmtDate, fmtMonth, fmtTime, daysOfMonth, monthStart, addMonths } from '../lib/fmt.js';
import { Bar, Card, MonthPicker, Shift, Spinner, ErrorBox, useLoad } from '../components/ui.jsx';
import ScheduleGrid, { Legend } from '../components/ScheduleGrid.jsx';
import { teamOf } from '../lib/fmt.js';

export default function Schedule() {
  const { profile: p, shifts } = useApp();
  const [month, setMonth] = useState(monthStart(p.today));
  const canTeam = p.has_subordinates || p.is_admin;
  const [view, setView] = useState('saya');
  const days = daysOfMonth(month);
  const end = days[days.length - 1];

  const [data, err, reload] = useLoad(async () => {
    const [months, sch, att, emps] = await Promise.all([
      select(supabase.from('schedule_months').select('*').eq('month', month)),
      select(supabase.from('schedules').select('employee_id,work_date,shift_code').gte('work_date', month).lte('work_date', end)
        .match(view === 'saya' ? { employee_id: p.id } : {}).limit(5000)),
      view === 'saya'
        ? select(supabase.from('attendance').select('*').eq('employee_id', p.id).gte('work_date', month).lte('work_date', end))
        : Promise.resolve([]),
      view === 'tim'
        ? select(supabase.from('employees').select('id,name,department,role,supervisor_id').eq('active', true).order('department').order('name'))
        : Promise.resolve([]),
    ]);
    const cells = {};
    sch.forEach((s) => { cells[`${s.employee_id}|${s.work_date}`] = s.shift_code; });
    const attBy = Object.fromEntries(att.map((a) => [a.work_date, a]));
    // Tim: hanya diri sendiri + bawahan (sudah dibatasi oleh database), sembunyikan atasan.
    const team = p.is_admin ? emps : teamOf(emps, p.id);
    return { published: months[0] && months[0].status === 'published', cells, attBy, team };
  }, [month, view]);

  return (
    <>
      <Bar title="Jadwal" />
      <div class="pad">
        <MonthPicker value={month} onChange={setMonth} fmt={fmtMonth} />
        {canTeam && (
          <div class="seg">
            <button class={view === 'saya' ? 'on' : ''} onClick={() => setView('saya')}>Jadwal saya</button>
            <button class={view === 'tim' ? 'on' : ''} onClick={() => setView('tim')}>Jadwal tim</button>
          </div>
        )}
        <ErrorBox error={err} onRetry={reload} />
        {!data ? <Spinner /> : !data.published && !p.is_admin ? (
          <Card><b>Jadwal {fmtMonth(month)} belum diterbitkan.</b><p class="muted">HR akan menerbitkan jadwal sebelum bulan dimulai.</p></Card>
        ) : view === 'tim' ? (
          <>
            {!data.published && <p class="muted">Draf, belum diterbitkan ke karyawan.</p>}
            <Legend shifts={shifts} />
            <ScheduleGrid employees={data.team} days={days} cells={data.cells} shifts={shifts} today={p.today} />
          </>
        ) : (
          <>
            <Card>
              <div class="list">
                {days.map((d) => {
                  const code = data.cells[`${p.id}|${d}`];
                  const s = shifts[code];
                  const a = data.attBy[d];
                  return (
                    <div class={`item ${d === p.today ? 'hl' : ''}`}>
                      <span>{fmtDate(d)}{d === p.today && <span class="pill p-info" style="margin-left:6px">Hari ini</span>}
                        {a && <div class="muted xs">Masuk {fmtTime(a.check_in)} · Pulang {fmtTime(a.check_out)}{a.late_minutes > 0 ? ` · telat ${a.late_minutes} mnt` : ''}</div>}
                      </span>
                      <span><Shift code={code} shifts={shifts} /> <span class="muted">{s ? (s.start_time ? `${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}` : s.name) : '–'}</span></span>
                    </div>
                  );
                })}
              </div>
            </Card>
            <a class="btn ghost" href="#/pengajuan/baru">Ajukan perubahan jadwal / cuti</a>
          </>
        )}
      </div>
    </>
  );
}
