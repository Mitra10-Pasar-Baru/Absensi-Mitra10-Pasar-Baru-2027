import { useState } from 'preact/hooks';
import { FileSpreadsheet, ImageOff, AlertTriangle } from 'lucide-preact';
import { useApp } from '../app.jsx';
import { supabase, rpc, select, selectAll } from '../lib/supabase.js';
import { fmtMonth, fmtDate, fmtTime, fmtDateTime, monthStart, daysOfMonth, downloadXlsx } from '../lib/fmt.js';
import { Bar, Card, MonthPicker, Spinner, ErrorBox, Empty, Shift, useData, Sheet, Row, Page, toast } from '../components/ui.jsx';

const KIND = { masuk: 'Masuk', pulang: 'Pulang', duplikat: 'Scan ganda', tidak_dikenal: 'QR tidak dikenal', nonaktif: 'Karyawan nonaktif' };
const sameDay = (ts, d) => fmtDate(ts, { year: 'numeric', month: '2-digit', day: '2-digit' }) === fmtDate(d, { year: 'numeric', month: '2-digit', day: '2-digit' });

function Photo({ src }) {
  return src
    ? <img src={src} alt="Foto dari tablet" class="mt-2 w-full max-w-80 rounded-box" />
    : <p class="mt-2 flex items-center gap-1 text-sm text-base-content/60"><ImageOff size={16} /> Tidak ada foto (kamera belum siap atau foto sudah lewat masa simpan).</p>;
}

function EmployeeMonth({ emp, month, onClose }) {
  const { shifts } = useApp();
  const days = daysOfMonth(month);
  const end = days[days.length - 1];
  const [photo, setPhoto] = useState(null);
  const [data, err] = useData(['empmonth', emp.employee_id, month], async () => {
    const [sch, att, scans] = await Promise.all([
      select(supabase.from('schedules').select('work_date,shift_code').eq('employee_id', emp.employee_id).gte('work_date', month).lte('work_date', end)),
      select(supabase.from('attendance').select('*').eq('employee_id', emp.employee_id).gte('work_date', month).lte('work_date', end)),
      select(supabase.from('scan_log').select('id,scanned_at,kind').eq('employee_id', emp.employee_id)
        .gte('scanned_at', month + 'T00:00:00+07:00').lte('scanned_at', end + 'T23:59:59+07:00').in('kind', ['masuk', 'pulang']).order('scanned_at')),
    ]);
    return { sch: Object.fromEntries(sch.map((s) => [s.work_date, s.shift_code])), att: Object.fromEntries(att.map((a) => [a.work_date, a])), scans };
  });

  const showPhoto = async (s) => {
    const r = await select(supabase.from('scan_log').select('photo').eq('id', s.id));
    setPhoto({ ...s, photo: r[0] && r[0].photo });
  };

  return (
    <Sheet title={`${emp.name} · ${fmtMonth(month)}`} onClose={onClose} wide>
      <ErrorBox error={err} />
      {photo && (
        <div class="mb-3 rounded-box bg-base-200 p-3">
          <b>{KIND[photo.kind]} · {fmtDateTime(photo.scanned_at)}</b>
          <Photo src={photo.photo} />
        </div>
      )}
      {!data ? <Spinner /> : (
        <div class="overflow-x-auto">
          <table class="table table-sm table-zebra">
            <thead><tr><th>Tanggal</th><th>Shift</th><th>Masuk</th><th>Pulang</th><th>Telat</th><th>Foto scan</th></tr></thead>
            <tbody>
              {days.map((d) => {
                const a = data.att[d];
                return (
                  <tr>
                    <td class="whitespace-nowrap">{fmtDate(d)}</td>
                    <td><Shift code={data.sch[d]} shifts={shifts} /></td>
                    <td>{a ? fmtTime(a.check_in) : ''}{a && a.source === 'koreksi' ? '*' : ''}</td>
                    <td>{a ? fmtTime(a.check_out) : ''}</td>
                    <td class={a && a.late_minutes ? 'text-warning' : ''}>{a && a.late_minutes ? `${a.late_minutes} mnt` : ''}</td>
                    <td class="whitespace-nowrap">{data.scans.filter((s) => sameDay(s.scanned_at, d)).map((s) => (
                      <button class="btn btn-link btn-xs px-1" onClick={() => showPhoto(s)}>{fmtTime(s.scanned_at)}</button>
                    ))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p class="mt-2 text-xs text-base-content/50">* = hasil koreksi absen yang disetujui atasan</p>
        </div>
      )}
    </Sheet>
  );
}

function SuspiciousScans({ month }) {
  const days = daysOfMonth(month);
  const [open, setOpen] = useState(null);
  const [data] = useData(['suspicious', month], () => select(supabase.from('scan_log').select('id,scanned_at,kind,photo')
    .in('kind', ['tidak_dikenal', 'nonaktif']).gte('scanned_at', month + 'T00:00:00+07:00').lte('scanned_at', days[days.length - 1] + 'T23:59:59+07:00')
    .order('scanned_at', { ascending: false }).limit(50)));
  if (!data || !data.length) return null;
  return (
    <Card class="mt-3">
      <b class="flex items-center gap-1"><AlertTriangle size={18} class="text-warning" /> Scan mencurigakan ({data.length})</b>
      <p class="text-xs text-base-content/60">QR yang tidak dikenal atau milik karyawan nonaktif. Periksa fotonya.</p>
      {data.map((s) => (
        <div>
          <Row right={<button class="btn btn-link btn-xs" onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? 'Tutup' : 'Foto'}</button>}>
            {KIND[s.kind]}<div class="text-xs text-base-content/50">{fmtDateTime(s.scanned_at)}</div>
          </Row>
          {open === s.id && <Photo src={s.photo} />}
        </div>
      ))}
    </Card>
  );
}

export default function Report() {
  const { profile: p } = useApp();
  const [month, setMonth] = useState(monthStart(p.today));
  const [dept, setDept] = useState('');
  const [sel, setSel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [rows, err, reload] = useData(['report', month], () => rpc('report_month', { p_month: month }));
  const depts = rows ? [...new Set(rows.map((r) => r.department).filter(Boolean))].sort() : [];
  const list = rows ? rows.filter((r) => !dept || r.department === dept) : [];
  const sum = (k) => list.reduce((a, r) => a + r[k], 0);

  // Satu file Excel berisi dua sheet: Rekap dan Detail harian.
  // eslint-disable-next-line no-unused-vars -- digantikan menu Tarik data absensi (HR & SM)
  const exportXlsx = async () => {
    setBusy(true);
    try {
      const days = daysOfMonth(month);
      const ids = list.map((r) => r.employee_id);
      const [att, sch] = await Promise.all([
        selectAll(() => supabase.from('attendance').select('*').in('employee_id', ids).gte('work_date', month).lte('work_date', days[days.length - 1]).order('id')),
        selectAll(() => supabase.from('schedules').select('*').in('employee_id', ids).gte('work_date', month).lte('work_date', days[days.length - 1]).order('employee_id').order('work_date')),
      ]);
      const a = Object.fromEntries(att.map((x) => [`${x.employee_id}|${x.work_date}`, x]));
      const s = Object.fromEntries(sch.map((x) => [`${x.employee_id}|${x.work_date}`, x.shift_code]));
      const detail = [['Tanggal', 'NIK', 'Nama', 'Bagian', 'Shift', 'Masuk', 'Pulang', 'Telat (menit)', 'Pulang cepat (menit)', 'Sumber']];
      for (const d of days) for (const r of list) {
        const k = `${r.employee_id}|${d}`; const x = a[k];
        if (!x && !s[k]) continue;
        detail.push([d, r.nik, r.name, r.department || '', s[k] || '', x ? fmtTime(x.check_in) : '', x ? fmtTime(x.check_out) : '', x ? x.late_minutes : '', x ? x.early_minutes : '', x ? x.source : '']);
      }
      await downloadXlsx(`absensi-${month.slice(0, 7)}${dept ? '-' + dept : ''}.xlsx`, {
        Rekap: [
          ['NIK', 'Nama', 'Peran', 'Bagian', 'Hari kerja', 'Hadir', 'Telat (kali)', 'Telat (menit)', 'Pulang cepat', 'Tidak absen pulang', 'Cuti', 'Sakit', 'Izin', 'Alpa'],
          ...list.map((r) => [r.nik, r.name, r.role, r.department || '', r.hari_kerja, r.hadir, r.telat, r.telat_menit, r.pulang_cepat, r.tidak_absen_pulang, r.cuti, r.sakit, r.izin, r.alpa]),
        ],
        'Detail harian': detail,
      });
    } catch (e) { toast(e.message, 'bad'); }
    setBusy(false);
  };

  return (
    <>
      <Bar title="Rekap absensi" backTo="/menu" />
      <Page>
        <div class="mb-3 flex flex-wrap items-center gap-2">
          <MonthPicker value={month} onChange={setMonth} fmt={fmtMonth} />
          {depts.length > 1 && (
            <select class="select select-sm w-auto" value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Bagian">
              <option value="">Semua bagian</option>{depts.map((d) => <option>{d}</option>)}
            </select>
          )}
          <span class="flex-1" />
          {/* Tarik data ke Excel hanya untuk HR & Store Manager (aturan Erik, 9 Des 2026) */}
          {p.can_export && (
            <a class="btn btn-sm btn-success" href="#/admin/tarik"><FileSpreadsheet size={16} /> Tarik data (Excel)</a>
          )}
        </div>
        <ErrorBox error={err} onRetry={reload} />
        {!rows ? <Spinner /> : (<>
          <div class="stats stats-vertical mb-3 w-full border border-base-300 bg-base-100 sm:stats-horizontal">
            <div class="stat py-3"><div class="stat-title">Kehadiran</div><div class="stat-value text-2xl">{Math.round((sum('hadir') / Math.max(1, sum('hadir') + sum('alpa'))) * 100)}%</div></div>
            <div class="stat py-3"><div class="stat-title">Telat</div><div class="stat-value text-2xl">{sum('telat')}x</div><div class="stat-desc">{sum('telat_menit')} menit</div></div>
            <div class="stat py-3"><div class="stat-title">Cuti/Sakit/Izin</div><div class="stat-value text-2xl">{sum('cuti') + sum('sakit') + sum('izin')}</div><div class="stat-desc">hari</div></div>
            <div class="stat py-3"><div class="stat-title">Alpa</div><div class={`stat-value text-2xl ${sum('alpa') ? 'text-error' : ''}`}>{sum('alpa')}</div><div class="stat-desc">hari</div></div>
          </div>
          {list.length ? (
            <div class="overflow-x-auto rounded-box border border-base-300 bg-base-100">
              <table class="table table-sm table-pin-cols">
                <thead><tr><th class="sticky-col">Karyawan</th><td>Hari kerja</td><td>Hadir</td><td>Telat</td><td>Menit telat</td><td>Plg cepat</td><td>Tak absen plg</td><td>Cuti</td><td>Sakit</td><td>Izin</td><td>Alpa</td></tr></thead>
                <tbody>
                  {list.map((r) => (
                    <tr class="hover:bg-base-200/50">
                      <th class="sticky-col font-normal"><button class="link link-primary font-semibold no-underline" onClick={() => setSel(r)}>{r.name}</button><div class="text-xs text-base-content/50">{r.role}{r.department ? ` · ${r.department}` : ''}</div></th>
                      <td>{r.hari_kerja}</td><td>{r.hadir}</td><td class={r.telat ? 'text-warning' : ''}>{r.telat}</td><td>{r.telat_menit}</td><td>{r.pulang_cepat}</td>
                      <td>{r.tidak_absen_pulang}</td><td>{r.cuti}</td><td>{r.sakit}</td><td>{r.izin}</td><td class={r.alpa ? 'font-bold text-error' : ''}>{r.alpa}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty>Tidak ada data.</Empty>}
          <p class="mt-2 text-xs text-base-content/50">Alpa = hari kerja yang sudah lewat tanpa absen masuk dan tanpa cuti/sakit/izin yang disetujui. Ketuk nama untuk melihat detail harian dan foto scan.</p>
          {p.is_admin && <SuspiciousScans month={month} />}
        </>)}
        {sel && <EmployeeMonth emp={sel} month={month} onClose={() => setSel(null)} />}
      </Page>
    </>
  );
}
