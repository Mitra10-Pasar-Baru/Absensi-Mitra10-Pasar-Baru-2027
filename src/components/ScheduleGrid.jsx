import { Shift } from './ui.jsx';
import { weekdayShort } from '../lib/fmt.js';

// Tabel jadwal tim: baris karyawan × kolom tanggal. onCell(empId, date) membuat sel bisa diketuk.
export default function ScheduleGrid({ employees, days, cells, shifts, onCell, today, dirty }) {
  return (
    <div class="overflow-auto rounded-box border border-base-300 bg-base-100">
      <table class="table table-xs">
        <thead>
          <tr>
            <th class="sticky-col">Karyawan</th>
            {days.map((d) => {
              const wd = weekdayShort(d).slice(0, 3);
              return (
                <th class={`px-0.5 text-center ${d === today ? 'bg-primary/10' : ''} ${wd === 'Min' ? 'text-error' : ''}`}>
                  <div class="text-[10px] font-normal">{wd}</div>{Number(d.slice(8))}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {employees.map((e) => (
            <tr class="hover:bg-base-200/50">
              <td class="sticky-col min-w-32 max-w-44 whitespace-normal">
                <div class="text-[13px] font-semibold leading-tight">{e.name}</div>
                <div class="text-[11px] text-base-content/50">{e.department || ''}</div>
              </td>
              {days.map((d) => {
                const k = `${e.id}|${d}`;
                const isDirty = dirty && dirty[k] !== undefined;
                return (
                  <td class={`px-0.5 text-center ${d === today ? 'bg-primary/10' : ''} ${onCell ? 'cursor-pointer' : ''}`}
                      onClick={onCell ? () => onCell(e.id, d) : undefined}>
                    <span class={isDirty ? 'rounded-md outline-2 outline-offset-1 outline-dashed outline-base-content' : ''}>
                      <Shift code={cells[k]} shifts={shifts} />
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Legend({ shifts }) {
  return (
    <div class="my-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-base-content/60">
      {Object.values(shifts).map((s) => (
        <span class="inline-flex items-center gap-1"><Shift code={s.code} shifts={shifts} /> {s.name}{s.start_time ? ` ${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}` : ''}</span>
      ))}
    </div>
  );
}
