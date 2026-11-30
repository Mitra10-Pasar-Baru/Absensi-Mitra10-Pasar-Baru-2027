import { Shift } from './ui.jsx';
import { weekdayShort } from '../lib/fmt.js';

// Tabel jadwal: baris karyawan × kolom tanggal. onCell(empId, date) membuat sel bisa diklik.
export default function ScheduleGrid({ employees, days, cells, shifts, onCell, today, dirty }) {
  return (
    <div class="grid">
      <table class="sched">
        <thead>
          <tr>
            <th>Karyawan</th>
            {days.map((d) => (
              <th class={`${d === today ? 'today' : ''} ${/Min|Sun/.test(weekdayShort(d)) ? 'sun' : ''}`}>
                <div class="dw">{weekdayShort(d).slice(0, 3)}</div>{Number(d.slice(8))}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {employees.map((e) => (
            <tr>
              <td><div class="nm">{e.name}</div><div class="muted xs">{e.department || ''}</div></td>
              {days.map((d) => {
                const k = `${e.id}|${d}`;
                return (
                  <td class={`${d === today ? 'today' : ''} ${dirty && dirty[k] !== undefined ? 'dirty' : ''}`}
                      onClick={onCell ? () => onCell(e.id, d) : undefined} style={onCell ? 'cursor:pointer' : ''}>
                    <Shift code={cells[k]} shifts={shifts} />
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
    <div class="legend">
      {Object.values(shifts).map((s) => (
        <span><Shift code={s.code} shifts={shifts} /> {s.name}{s.start_time ? ` ${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}` : ''}</span>
      ))}
    </div>
  );
}
