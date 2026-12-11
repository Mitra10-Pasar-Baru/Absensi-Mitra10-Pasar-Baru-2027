import { useState } from 'preact/hooks';
import { CalendarPlus } from 'lucide-preact';
import { useApp } from '../app.jsx';
import { supabase, select, selectAll } from '../lib/supabase.js';
import { fmtDateLong, fmtMonth, fmtTime, daysOfMonth, monthStart, teamOf } from '../lib/fmt.js';
import { Bar, Card, MonthPicker, Shift, Spinner, ErrorBox, useData, Page } from '../components/ui.jsx';
import ScheduleGrid, { Legend } from '../components/ScheduleGrid.jsx';
import MonthCalendar from '../components/MonthCalendar.jsx';

export default function Schedule() {
  const { profile: p, shifts } = useApp();
  const [month, setMonth] = useState(monthStart(p.today));
  const canTeam = p.has_subordinates || p.is_admin;
  const [view, setView] = useState('saya');
  const [picked, setPicked] = useState(null);
  const days = daysOfMonth(month);
  const end = days[days.length - 1];

  const [data, err, reload] = useData(['schedule', view, month], async () => {
    const [months, live, sch, att, emps] = await Promise.all([
      select(supabase.from('schedule_months').select('*').eq('month', month)),
      select(supabase.from('schedule_live').select('employee_id').eq('month', month).eq('employee_id', p.id)),
      selectAll(() => supabase.from('schedules').select('employee_id,work_date,shift_code').gte('work_date', month).lte('work_date', end)
        .match(view === 'saya' ? { employee_id: p.id } : {}).order('employee_id').order('work_date')),
      view === 'saya'
        ? select(supabase.from('attendance').select('*').eq('employee_id', p.id).gte('work_date', month).lte('work_date', end))
        : Promise.resolve([]),
      view === 'tim'
        ? select(supabase.from('employees').select('id,name,department,role,supervisor_id').eq('active', true).eq('lp_pintu', false).order('department').order('name'))
        : Promise.resolve([]),
    ]);
    const cells = {}, mine = {};
    sch.forEach((s) => { cells[`${s.employee_id}|${s.work_date}`] = s.shift_code; if (s.employee_id === p.id) mine[s.work_date] = s.shift_code; });
    return {
      published: (months[0] && months[0].status === 'published') || live.length > 0, cells, mine,
      attBy: Object.fromEntries(att.map((a) => [a.work_date, a])),
      team: p.is_admin ? emps : teamOf(emps, p),
    };
  });

  const pickedShift = picked && data && shifts[data.mine[picked]];
  const pickedAtt = picked && data && data.attBy[picked];

  return (
    <>
      <Bar title="Jadwal" />
      <Page>
        <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
          <MonthPicker value={month} onChange={(m) => { setMonth(m); setPicked(null); }} fmt={fmtMonth} />
          {canTeam && (
            <div role="tablist" class="tabs tabs-box tabs-sm">
              <button role="tab" class={`tab ${view === 'saya' ? 'tab-active' : ''}`} onClick={() => setView('saya')}>Jadwal saya</button>
              <button role="tab" class={`tab ${view === 'tim' ? 'tab-active' : ''}`} onClick={() => setView('tim')}>Jadwal tim</button>
            </div>
          )}
        </div>
        <ErrorBox error={err} onRetry={reload} />
        {!data ? <Spinner /> : !data.published && !p.is_admin ? (
          <Card><b>Jadwal {fmtMonth(month)} belum diterbitkan.</b><p class="text-sm text-base-content/60">HR akan menerbitkan jadwal sebelum bulan dimulai.</p></Card>
        ) : (
          <>
            {!data.published && <div role="alert" class="alert alert-warning alert-soft mb-2 text-sm">Draf, belum diterbitkan ke karyawan.</div>}
            <Legend shifts={shifts} />
            {view === 'tim' ? (
              <ScheduleGrid employees={data.team} days={days} cells={data.cells} shifts={shifts} today={p.today} />
            ) : (
              <>
                <MonthCalendar month={month} cells={data.mine} att={data.attBy} shifts={shifts} onDate={setPicked} />
                {picked && (
                  <Card class="mt-3">
                    <b>{fmtDateLong(picked)}</b>
                    <div class="flex items-center gap-2"><Shift code={data.mine[picked]} shifts={shifts} />
                      <span>{pickedShift ? (pickedShift.start_time ? `${pickedShift.name} ${pickedShift.start_time.slice(0, 5)}–${pickedShift.end_time.slice(0, 5)}` : pickedShift.name) : 'Tidak ada jadwal'}</span></div>
                    {pickedAtt && <div class="text-sm text-base-content/60">Masuk {fmtTime(pickedAtt.check_in)} · Pulang {fmtTime(pickedAtt.check_out)}{pickedAtt.late_minutes > 0 ? ` · telat ${pickedAtt.late_minutes} mnt` : ''}</div>}
                  </Card>
                )}
                <p class="mt-2 text-xs text-base-content/50">Ketuk kode shift untuk melihat detail. Jam di bawah kode = jam absen masuk.</p>
                <a class="btn btn-soft btn-primary mt-3 w-full" href="#/pengajuan/baru"><CalendarPlus size={18} /> Ajukan perubahan jadwal / cuti</a>
              </>
            )}
          </>
        )}
      </Page>
    </>
  );
}
