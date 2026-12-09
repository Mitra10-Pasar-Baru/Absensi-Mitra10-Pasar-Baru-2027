export const TZ = 'Asia/Jakarta';

export const fmtTime = (ts) => ts ? new Date(ts).toLocaleTimeString('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }) : '–';
export const fmtDate = (d, opts = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  d ? new Date(typeof d === 'string' && d.length === 10 ? d + 'T12:00:00+07:00' : d).toLocaleDateString('id-ID', { timeZone: TZ, ...opts }) : '–';
export const fmtDateLong = (d) => fmtDate(d, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const fmtDateTime = (ts) => ts ? `${fmtDate(ts, { day: 'numeric', month: 'short' })} ${fmtTime(ts)}` : '–';
export const fmtMonth = (m) => fmtDate(m, { month: 'long', year: 'numeric' });

// Tanggal hari ini di WIB dalam format YYYY-MM-DD
export function todayStr() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
export const monthStart = (d = todayStr()) => d.slice(0, 7) + '-01';
export function addMonths(m, n) {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return d.toISOString().slice(0, 10);
}
export function daysOfMonth(m) {
  const [y, mo] = m.split('-').map(Number);
  const n = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${m.slice(0, 7)}-${String(i + 1).padStart(2, '0')}`);
}
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const weekdayShort = (d) => fmtDate(d, { weekday: 'short' });
export const hhmm = (t) => t ? String(t).slice(0, 5) : '';

export const ROLE_LABEL = { store_manager: 'Store Manager', manager: 'Manager', hr: 'HR', team_leader: 'Team Leader', staff: 'Staff' };
export const ROLE_LEVEL = { store_manager: 5, manager: 4, hr: 3, team_leader: 2, staff: 1 };

export const REQ_LABEL = {
  tukar_jadwal: 'Tukar jadwal', cuti: 'Cuti', sakit: 'Sakit', izin: 'Izin', koreksi_absen: 'Koreksi absen', lembur: 'Lembur',
  pakai_hp: 'Izin pakai HP', dinas_luar: 'Dinas luar (keluar area kerja)',
};
// Pengajuan satu tanggal dengan jam mulai–selesai (disimpan di corr_in / corr_out).
export const TIME_REQ = {
  pakai_hp: ['Jam mulai pakai HP', 'Jam selesai'],
  dinas_luar: ['Jam keluar', 'Jam kembali'],
};
export const STATUS = {
  pending: ['Menunggu', 'badge-warning'], approved: ['Disetujui', 'badge-success'], rejected: ['Ditolak', 'badge-error'], cancelled: ['Dibatalkan', 'badge-neutral'],
};

export function reqSummary(r) {
  const range = r.date_from === r.date_to ? fmtDate(r.date_from) : `${fmtDate(r.date_from)} – ${fmtDate(r.date_to)}`;
  if (r.type === 'tukar_jadwal') {
    const cur = r.status === 'pending' ? [...new Set((r.current_shifts || []).map((s) => s.name))].join('/') : '';
    return `${range}: ${cur ? cur + ' → ' : 'menjadi '}${r.new_shift_name || r.new_shift}`;
  }
  if (r.type === 'koreksi_absen') return `${range}: masuk ${hhmm(r.corr_in) || '–'}, pulang ${hhmm(r.corr_out) || '–'}`;
  if (r.type === 'pakai_hp') return `${range}, ${hhmm(r.corr_in)}–${hhmm(r.corr_out)}`;
  if (r.type === 'dinas_luar') return `${range}: keluar ${hhmm(r.corr_in)}, kembali ${hhmm(r.corr_out)}`;
  return range;
}

export const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

// Ekspor ke file Excel (.xlsx) dengan SheetJS. Dimuat hanya saat dibutuhkan agar aplikasi tetap ringan.
export async function downloadXlsx(filename, sheets) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = rows[0].map((_, c) => ({ wch: Math.min(40, Math.max(8, ...rows.map((r) => String(r[c] ?? '').length + 2))) }));
    ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: rows[0].length - 1 } }) };
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  }
  XLSX.writeFile(wb, filename, { compression: true });
}

// Diri sendiri + semua bawahan (langsung & tidak langsung) dari daftar karyawan.
// Diri sendiri + bawahan; Team Leader juga semua Staff di bagiannya (sama dengan team_ids() di database).
export function teamOf(emps, me) {
  const meId = me.id;
  const ids = new Set([meId]);
  if (me.role === 'team_leader' && me.department) {
    for (const e of emps) if (e.role === 'staff' && e.department === me.department) ids.add(e.id);
  }
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of emps) if (!ids.has(e.id) && ids.has(e.supervisor_id)) { ids.add(e.id); grew = true; }
  }
  return emps.filter((e) => ids.has(e.id));
}

// Sama dengan fungsi bagian() di database (0013): Sales dipecah per zona.
export const bagian = (dept, zone) => (dept === 'Sales' ? `Sales · ${(zone || '').trim() || 'tanpa zona'}` : dept);
