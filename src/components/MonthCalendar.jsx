import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import idLocale from '@fullcalendar/core/locales/id';
import { Shift } from './ui.jsx';
import { fmtTime } from '../lib/fmt.js';

/**
 * Kalender bulanan (FullCalendar) untuk jadwal pribadi.
 * cells: { 'YYYY-MM-DD': kodeShift }, att: { 'YYYY-MM-DD': baris absen }
 */
export default function MonthCalendar({ month, cells, att, shifts, onDate }) {
  const events = Object.entries(cells).map(([date, code]) => ({ start: date, allDay: true, extendedProps: { code, a: att[date] } }));
  return (
    <div class="rounded-box border border-base-300 bg-base-100 p-1">
      <FullCalendar
        key={month}
        plugins={[dayGridPlugin]}
        initialView="dayGridMonth"
        initialDate={month}
        locale={idLocale}
        headerToolbar={false}
        height="auto"
        fixedWeekCount={false}
        showNonCurrentDates={false}
        dayMaxEvents={false}
        events={events}
        eventBackgroundColor="transparent"
        eventBorderColor="transparent"
        eventClick={onDate ? (i) => onDate(i.event.startStr) : undefined}
        eventContent={({ event }) => {
          const { code, a } = event.extendedProps;
          return (
            <div class="flex flex-col items-start gap-0.5 leading-tight">
              <Shift code={code} shifts={shifts} />
              {a && a.check_in && (
                <span class={`text-[10px] ${a.late_minutes > 0 ? 'text-warning' : 'text-success'}`}>{fmtTime(a.check_in)}</span>
              )}
            </div>
          );
        }}
      />
    </div>
  );
}
