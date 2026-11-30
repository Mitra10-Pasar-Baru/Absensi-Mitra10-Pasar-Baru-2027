import { useState } from 'preact/hooks';
import { useApp } from '../app.jsx';
import { supabase, rpc, select } from '../lib/supabase.js';
import { fmtMonth, fmtDate, fmtTime, fmtDateTime, monthStart, daysOfMonth, downloadCsv } from '../lib/fmt.js';
import { Bar, Card, MonthPicker, Spinner, ErrorBox, Empty, Shift, useLoad } from '../components/ui.jsx';

const KIND = { masuk: 'Masuk', pulang: 'Pulang', duplikat: 'Scan ganda', tidak_dikenal: 'QR tidak dikenal', nonaktif: 'Karyawan nonaktif' };

function EmployeeMonth({ emp, month, onClose }) {
  const { shifts } = useApp();
  const days = daysOfMonth(month);
  const end = days[days.length - 1];
  const [photo, setPhoto] = useState(null);
  const [data, err] = useLoad(async () => {
    const [sch, att, scans] = await Promise.all([
      select(supabase.from('schedules').select('work_date,shift_code').eq('employee_id', emp.employee_id).gte('work_date', month).lte('work_date', end)),
      select(supabase.from('attendance').select('*').eq('employee_id', emp.employee_id).gte('work_date', month).lte('work_date', end)),
      select(supabase.from('scan_log').select('id,scanned_at,kind').eq('employee_id', emp.employee_id)
        .gte('scanned_at', month + 'T00:00:00+07:00').lte('scanned_at', end + 'T23:59:59+07:00').in('kind', ['masuk', 'pulang']).order('scanned_at')),
    ]);
    return { sch: Object.fromEntries(sch.map((s) => [s.work_date, s.shift_code])), att: Object.fromEntries(att.map((a) => [a.work_date, a])), scans };
  }, [emp.employee_id, month]);

  const showPhoto = async (s) => {
    const r = await select(supabase.from('scan_log').select('photo').eq('id', s.id));
    setPhoto({ ...s, photo: r[0] && r[0].photo });
  };

  return (
    <div class="sheet" onClick={(e) => e.target.classList.contains('sheet') && onClose()}>
      <div class="sheet-body">
        <div class="row-between"><b>{emp.name} · {fmtMonth(month)}</b><button class="iconbtn" onClick={onClose} aria-label="Tutup">✕</button></div>
        <ErrorBox error={err} />
        {!data ? <Spinner /> : (
          <div class="grid" style="margin-top:8px">
            <table>
              <thead><tr><th>Tanggal</th><th>Shift</th><th>Masuk</th><th>Pulang</th><th>Telat</th><th>Foto</th></tr></thead>
              <tbody>
                {days.map((d) => {
                  const a = data.att[d];
                  const sc = data.scans.filter((s) => s.scanned_at && fmtDate(s.scanned_at, { year: 'numeric', month: '2-digit', day: '2-digit' }) === fmtDate(d, { year: 'numeric', month: '2-digit', day: '2-digit' }));
                  return (
                    <tr>
                      <td>{fmtDate(d)}</td>
                      <td><Shift code={data.sch[d]} shifts={shifts} /></td>
                      <td>{a ? fmtTime(a.check_in) : ''}{a && a.source === 'koreksi' ? '*' : ''}</td>
                      <td>{a ? fmtTime(a.check_out) : ''}</td>
                      <td>{a && a.late_minutes ? `${a.late_minutes} mnt` : ''}</td>
                      <td>{sc.map((s) => <button class="link" onClick={() => showPhoto(s)}>{fmtTime(s.scanned_at)}</button>)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p class="muted xs pad">* = hasil koreksi absen yang disetujui atasan</p>
          </div>
        )}
        {photo && (
          <Card style="margin-top:10px">
            <b>{KIND[photo.kind]} · {fmtDateTime(photo.scanned_at)}</b>
            {photo.photo ? <img src={photo.photo} alt="Foto dari tablet" class="scanphoto" /> : <p class="muted">Tidak ada foto (kamera tidak siap atau scan offline penuh).</p>}
          </Card>
        )}
      </div>
    </div>
  );
}

function UnknownScans({ month }) {
  const days = daysOfMonth(month);
  const [open, setOpen] = useState(null);
  const [data] = useLoad(() => select(supabase.from('scan_log').select('id,scanned_at,kind,raw,photo,employee_id')
    .in('kind', ['tidak_dikenal', 'nonaktif']).gte('scanned_at', month + 'T00:00:00+07:00').lte('scanned_at', days[days.length - 1] + 'T23:59:59+07:00')
    .order('scanned_at', { ascending: false }).limit(50)), [month]);
  if (!data || !data.length) return null;
  return (
    <Card>
      <b>Scan mencurigakan ({data.length})</b>
      <p class="muted xs">QR yang tidak dikenal atau milik karyawan nonaktif. Periksa fotonya.</p>
      <div class="list">
        {data.map((s) => (
          <div class="item">
            <span>{KIND[s.kind]}<div class="muted xs">{fmtDateTime(s.scanned_at)}</div></span>
            <button class="link" onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? 'Tutup' : 'Foto'}</button>
          </div>
        ))}
      </div>
      {open && (() => { const s = data.find((x) => x.id === open); return s.photo ? <img src={s.photo} class="scanphoto" alt="Foto scan" /> : <p class="muted">Tidak ada foto.</p>; })()}
    </Card>
  );
}

export default function Report() {
  const { profile: p } = useApp();
  const [month, setMonth] = useState(monthStart(p.today));
  const [dept, setDept] = useState('');
  const [sel, setSel] = useState(null);
  const [rows, err, reload] = useLoad(() => rpc('report_month', { p_month: month }), [month]);
  const depts = rows ? [...new Set(rows.map((r) => r.department).filter(Boolean))].sort() : [];
  const list = rows ? rows.filter((r) => !dept || r.department === dept) : [];
  const sum = (k) => list.reduce((a, r) => a + r[k], 0);

  const exportSummary = () => {
    downloadCsv(`rekap-absensi-${month.slice(0, 7)}.csv`, [
      ['NIK', 'Nama', 'Peran', 'Bagian', 'Hari kerja', 'Hadir', 'Telat (kali)', 'Telat (menit)', 'Pulang cepat', 'Tidak absen pulang', 'Cuti', 'Sakit', 'Izin', 'Alpa'],
      ...list.map((r) => [r.nik, r.name, r.role, r.department, r.hari_kerja, r.hadir, r.telat, r.telat_menit, r.pulang_cepat, r.tidak_absen_pulang, r.cuti, r.sakit, r.izin, r.alpa]),
    ]);
  };
  const exportDetail = async () => {
    const days = daysOfMonth(month);
    const ids = list.map((r) => r.employee_id);
    const [att, sch] = await Promise.all([
      select(supabase.from('attendance').select('*').in('employee_id', ids).gte('work_date', month).lte('work_date', days[days.length - 1]).limit(10000)),
      select(supabase.from('schedules').select('*').in('employee_id', ids).gte('work_date', month).lte('work_date', days[days.length - 1]).limit(10000)),
    ]);
    const a = Object.fromEntries(att.map((x) => [`${x.employee_id}|${x.work_date}`, x]));
    const s = Object.fromEntries(sch.map((x) => [`${x.employee_id}|${x.work_date}`, x.shift_code]));
    const out = [['Tanggal', 'NIK', 'Nama', 'Bagian', 'Shift', 'Masuk', 'Pulang', 'Telat (menit)', 'Pulang cepat (menit)', 'Sumber']];
    for (const d of days) for (const r of list) {
      const k = `${r.employee_id}|${d}`; const x = a[k];
      if (!x && !s[k]) continue;
      out.push([d, r.nik, r.name, r.department, s[k] || '', x ? fmtTime(x.check_in) : '', x ? fmtTime(x.check_out) : '', x ? x.late_minutes : '', x ? x.early_minutes : '', x ? x.source : '']);
    }
    downloadCsv(`detail-absensi-${month.slice(0, 7)}.csv`, out);
  };

  return (
    <>
      <Bar title="Rekap absensi" backTo="/menu" />
      <div class="pad">
        <div class="toolbar">
          <MonthPicker value={month} onChange={setMonth} fmt={fmtMonth} />
          {depts.length > 1 && (
            <select value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Bagian" style="width:auto">
              <option value="">Semua bagian</option>{depts.map((d) => <option>{d}</option>)}
            </select>
          )}
          <span class="grow" />
          <button class="btn ghost sm" onClick={exportSummary} disabled={!rows}>Unduh rekap (Excel)</button>
          <button class="btn ghost sm" onClick={exportDetail} disabled={!rows}>Unduh detail harian</button>
        </div>
        <ErrorBox error={err} onRetry={reload} />
        {!rows ? <Spinner /> : (<>
          <div class="stats">
            <div class="stat"><span class="muted">Kehadiran</span><b>{sum('hari_kerja') ? Math.round((sum('hadir') / Math.max(1, sum('hadir') + sum('alpa'))) * 100) : 0}%</b></div>
            <div class="stat"><span class="muted">Telat</span><b>{sum('telat')}x</b></div>
            <div class="stat"><span class="muted">Cuti/Sakit/Izin</span><b>{sum('cuti') + sum('sakit') + sum('izin')} hari</b></div>
            <div class="stat"><span class="muted">Alpa</span><b>{sum('alpa')} hari</b></div>
          </div>
          {list.length ? (
            <div class="grid">
              <table>
                <thead><tr><th>Karyawan</th><th>Hari kerja</th><th>Hadir</th><th>Telat</th><th>Menit telat</th><th>Plg cepat</th><th>Tak absen plg</th><th>Cuti</th><th>Sakit</th><th>Izin</th><th>Alpa</th></tr></thead>
                <tbody>
                  {list.map((r) => (
                    <tr>
                      <td><button class="link" onClick={() => setSel(r)}>{r.name}</button><div class="muted xs">{r.role}{r.department ? ` · ${r.department}` : ''}</div></td>
                      <td>{r.hari_kerja}</td><td>{r.hadir}</td><td>{r.telat}</td><td>{r.telat_menit}</td><td>{r.pulang_cepat}</td>
                      <td>{r.tidak_absen_pulang}</td><td>{r.cuti}</td><td>{r.sakit}</td><td>{r.izin}</td><td class={r.alpa ? 'bad' : ''}>{r.alpa}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty>Tidak ada data.</Empty>}
          <p class="muted xs">Alpa = hari kerja yang sudah lewat tanpa absen masuk dan tanpa cuti/sakit/izin yang disetujui. Ketuk nama untuk melihat detail harian dan foto scan.</p>
          {p.is_admin && <UnknownScans month={month} />}
        </>)}
        {sel && <EmployeeMonth emp={sel} month={month} onClose={() => setSel(null)} />}
      </div>
    </>
  );
}
