// Laporan bulanan: siapkan tabel data absensi bulan lalu (isi sama dengan menu "Tarik data absensi")
// untuk disusun jadi Excel & dikirim email oleh Apps Script (pemicu waktu tanggal 1). Dilindungi token.
// Sengaja tanpa pustaka Excel: penyusunan file dilakukan di Google (batas CPU Edge Function kecil).
import { createClient } from 'npm:@supabase/supabase-js@2';

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const BLN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const hm = (s: string | null) => (s ? String(s).slice(0, 5) : '');
const mins = (s: string | null) => { if (!s) return null; const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
const dow = (d: string) => new Date(d + 'T00:00:00Z').getUTCDay();

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const token = req.headers.get('x-token') ?? url.searchParams.get('token') ?? '';
  const bulan = url.searchParams.get('bulan'); // opsional YYYY-MM (uji / kirim ulang)
  if (bulan && !/^\d{4}-\d{2}$/.test(bulan)) return json({ error: 'Format bulan harus YYYY-MM' }, 400);
  const { data, error } = await sb.rpc('report_monthly_export', { p_token: token, p_month: bulan ? `${bulan}-01` : null });
  if (error) return json({ error: error.message }, /Token/.test(error.message) ? 401 : 500);

  const d = data.data, grace = Number(d.grace) || 5, brk = Number(d.break) || 60;
  const from: string = data.from, m = Number(from.slice(5, 7)) - 1, y = from.slice(0, 4);
  const emps: any[] = d.employees || [], days: any[] = d.days || [];

  // Detail Harian + hitungan per karyawan
  const per: Record<string, any> = {};
  const detail = days.map((x) => {
    const [tgl, nik, name, dept, jab, sh, st, en, cin, cout, bo, bb, bmin, dl, hp, code, appr, ket] = x;
    const vst = mins(st), ven = mins(en), vin = mins(cin), vout = mins(cout);
    const lateRaw = vin != null && vst != null ? vin - vst : null;
    const late = lateRaw == null ? '' : lateRaw > grace ? lateRaw : 0;
    const early = vout != null && ven != null ? Math.max(0, ven - vout) : '';
    const dur = bmin == null ? '' : Number(bmin);
    const work = vin != null && vout != null ? (((vout - vin) % 1440) + 1440) % 1440 - (dur === '' ? 0 : dur) : '';
    const o = per[nik] ||= { total: 0, c: {} as Record<string, number>, late: 0, work: 0, br: 0, dl: 0, hp: 0, no: 0 };
    o.total++; o.c[code ?? ''] = (o.c[code ?? ''] || 0) + 1;
    if (typeof late === 'number') o.late += late;
    if (typeof work === 'number') o.work += work;
    if (dur !== '' && dur > brk) o.br++;
    o.dl += Number(dl) || 0; o.hp += Number(hp) || 0;
    if (['A', 'T', 'M'].includes(code)) o.no++;
    return [tgl, HARI[dow(tgl)], nik, name, dept || '-', jab, sh || '', hm(st), hm(en), hm(cin), hm(cout), late, early, hm(bo), hm(bb), dur,
      dur === '' ? '' : dur > brk ? 'Ya' : 'Tidak', work === '' ? '' : `${Math.floor(work / 60)}:${String(work % 60).padStart(2, '0')}`,
      Number(dl) || 0, Number(hp) || 0, code ?? '', ['A', 'T', 'M'].includes(code) ? 'Tidak' : 'Ya', appr || '-', ket || ''];
  });
  const C = (o: any, k: string) => o.c[k] || 0;

  // Rekap Karyawan
  const rekap = emps.map((e) => {
    const o = per[e.nik] || { total: 0, c: {}, late: 0, work: 0, br: 0, dl: 0, hp: 0, no: 0 };
    const hadir = C(o, 'H') + C(o, 'T') + C(o, 'M'), sched = o.total - C(o, 'L') - C(o, 'M') - C(o, '-') - C(o, '');
    return [e.nik, e.name, e.department || '-', e.jab, sched, hadir, C(o, 'T'), o.late, C(o, 'A'), C(o, 'C'), C(o, 'S'), C(o, 'I'), C(o, 'L'), C(o, 'M'),
      sched ? (hadir - C(o, 'M')) / sched : '', `${Math.floor(o.work / 60)}:${String(Math.round(o.work % 60)).padStart(2, '0')}`, o.br, o.dl, o.hp, o.no];
  });

  // Ringkasan per bagian (juga untuk isi email)
  const byD: Record<string, any> = {};
  rekap.forEach((r) => {
    const b = byD[r[2]] ||= { bagian: r[2], karyawan: 0, jadwal: 0, hadir: 0, m: 0, telat: 0, alpa: 0, csi: 0, br: 0, dl: 0, hp: 0, no: 0 };
    b.karyawan++; b.jadwal += r[4]; b.hadir += r[5]; b.m += r[13]; b.telat += r[6]; b.alpa += r[8]; b.csi += r[9] + r[10] + r[11];
    b.br += r[16]; b.dl += r[17]; b.hp += r[18]; b.no += r[19];
  });
  const list = Object.values(byD).sort((a: any, b: any) => a.bagian.localeCompare(b.bagian));
  const tot = list.reduce((t: any, b: any) => { for (const k of Object.keys(t)) if (k !== 'bagian') t[k] += b[k]; return t; },
    { bagian: 'TOTAL', karyawan: 0, jadwal: 0, hadir: 0, m: 0, telat: 0, alpa: 0, csi: 0, br: 0, dl: 0, hp: 0, no: 0 });
  const ringkasan = [...list, tot].map((b: any) => ({ ...b, persen: b.jadwal ? (b.hadir - b.m) / b.jadwal : null }));

  // Matriks Kehadiran
  const nDays = Number(data.to.slice(8, 10));
  const codeBy: Record<string, string> = {};
  days.forEach((x) => { codeBy[`${x[1]}|${Number(String(x[0]).slice(8, 10))}`] = x[15] ?? ''; });
  const matriks = emps.map((e) => {
    const codes = Array.from({ length: nDays }, (_, i) => codeBy[`${e.nik}|${i + 1}`] ?? '');
    const n = (k: string) => codes.filter((c) => c === k).length;
    return [e.nik, e.name, e.department || '-', ...codes, n('H'), n('T'), n('A'), n('C') + n('S') + n('I'), n('L')];
  });
  const hariHdr = Array.from({ length: nDays }, (_, i) => `${i + 1} ${HARI[dow(`${from.slice(0, 8)}${String(i + 1).padStart(2, '0')}`)].slice(0, 3)}`);

  const sheets = [
    { name: 'Ringkasan', header: ['Bagian', 'Jumlah Karyawan', 'Hari Terjadwal Kerja', 'Hadir', '% Kehadiran', 'Terlambat (x)', 'Tidak Hadir Tanpa Approval', 'Cuti/Sakit/Izin', 'Istirahat Lewat Batas (x)', 'Dinas Luar (x)', 'Izin HP (x)', 'Tidak Sesuai Jadwal (x)'],
      rows: ringkasan.map((b: any) => [b.bagian, b.karyawan, b.jadwal, b.hadir, b.persen ?? '', b.telat, b.alpa, b.csi, b.br, b.dl, b.hp, b.no]),
      widths: [18, 11, 12, 9, 11, 11, 13, 11, 12, 10, 9, 12], pct: [5], totalRow: true, freeze: [1, 1] },
    { name: 'Rekap Karyawan', header: ['NIK', 'Nama Karyawan', 'Bagian', 'Jabatan', 'Hari Terjadwal Kerja', 'Hadir', 'Terlambat (x)', 'Total Telat (mnt)', 'Tidak Hadir Tanpa Approval', 'Cuti', 'Sakit', 'Izin', 'Libur', 'Masuk Saat Libur', '% Kehadiran', 'Total Jam Kerja', 'Istirahat Lewat Batas (x)', 'Dinas Luar (x)', 'Izin HP (x)', 'Tidak Sesuai Jadwal (x)'],
      rows: rekap, widths: [10, 24, 14, 12, 10, 8, 9, 9, 11, 7, 7, 7, 7, 9, 10, 10, 10, 9, 8, 10], pct: [15], redIfPositive: [7, 9, 17, 20], freeze: [1, 2] },
    { name: 'Detail Harian', header: ['Tanggal', 'Hari', 'NIK', 'Nama Karyawan', 'Bagian', 'Jabatan', 'Shift', 'Jam Mulai Shift', 'Jam Selesai Shift', 'Absen Masuk', 'Absen Pulang', 'Terlambat (mnt)', 'Pulang Cepat (mnt)', 'Istirahat Keluar', 'Istirahat Kembali', 'Durasi Istirahat (mnt)', 'Istirahat Lewat Batas', 'Jam Kerja Bersih', 'Dinas Luar (x)', 'Izin HP (x)', 'Kode', 'Sesuai Jadwal', 'Approval Atasan', 'Keterangan'],
      rows: detail, widths: [11, 8, 10, 24, 14, 12, 8, 9, 9, 9, 9, 10, 10, 9, 9, 10, 10, 9, 9, 8, 7, 9, 24, 32], date: [1], codeCol: 21, freeze: [1, 4] },
    { name: 'Matriks Kehadiran', header: ['NIK', 'Nama Karyawan', 'Bagian', ...hariHdr, 'H', 'T', 'A', 'C/S/I', 'L'],
      rows: matriks, widths: [10, 24, 14, ...hariHdr.map(() => 5), 6, 6, 6, 7, 6], codeRange: [4, 3 + nDays], freeze: [1, 3] },
    { name: 'Log Keluar-Masuk', header: ['Tanggal', 'Jam Scan', 'NIK', 'Nama Karyawan', 'Bagian', 'Jenis Scan', 'Perangkat', 'Catatan'],
      rows: (d.logs || []).map((x: any[]) => [x[0], hm(x[1]), x[2], x[3], x[4], x[5], x[6], x[7] || '']), widths: [11, 9, 10, 24, 14, 18, 20, 32], date: [1], freeze: [1, 0] },
    { name: 'Izin HP & Dinas Luar', header: ['Kode', 'Tanggal', 'NIK', 'Nama Karyawan', 'Bagian', 'Jenis', 'Jam Mulai (izin)', 'Jam Selesai (izin)', 'Alasan', 'Status', 'Disetujui Oleh', 'Realisasi Keluar (scan)', 'Realisasi Kembali (scan)'],
      rows: (d.izin || []).map((x: any[]) => [x[0], x[1], x[2], x[3], x[4], x[5], hm(x[6]), hm(x[7]), x[8], x[9], x[10], hm(x[11]), hm(x[12])]), widths: [9, 11, 10, 24, 14, 13, 10, 10, 28, 16, 18, 11, 11], date: [2], freeze: [1, 4] },
  ];

  return json({
    filename: `Absensi_Bulanan_${BLN[m]}-${y}_Semua`, bulan: `${BULAN[m]} ${y}`, from, to: data.to,
    recipients: data.recipients, karyawan: emps.length, grace, istirahat: brk, ringkasan, sheets,
  });
});
