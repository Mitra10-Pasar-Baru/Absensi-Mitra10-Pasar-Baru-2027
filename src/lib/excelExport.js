// Tarik data absensi ke Excel (.xlsx) dengan format yang disetujui (mockup 9 Des 2026):
// Info · Ringkasan · Rekap Karyawan · Detail Harian · Matriks Kehadiran (1 sheet per bulan) ·
// Log Keluar-Masuk · Izin HP & Dinas Luar. Rumus Excel ikut ditulis beserta hasilnya, sehingga
// angka tetap tampil di penampil file HP dan tetap menghitung ulang di Excel.
// ExcelJS dimuat dari CDN hanya saat tombol Unduh ditekan agar aplikasi tetap ringan.

const EXCELJS_URL = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
let loading = null;
export function loadExcelJS() {
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = EXCELJS_URL; s.async = true;
      s.onload = () => (window.ExcelJS ? resolve(window.ExcelJS) : reject(new Error('Pustaka Excel gagal dimuat')));
      s.onerror = () => { loading = null; reject(new Error('Pustaka Excel gagal dimuat. Periksa koneksi internet lalu coba lagi.')); };
      document.head.appendChild(s);
    });
  }
  return loading;
}

const BLUE = 'FF0B4EA2', RED = 'FFE2231A', MUTED = 'FF5D6B7C';
const F = 'Arial';
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const BLN3 = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const cfFill = (argb) => ({ type: 'pattern', pattern: 'solid', bgColor: { argb } });
const thin = { style: 'thin', color: { argb: 'FFD5DCE6' } };
const box = { top: thin, left: thin, bottom: thin, right: thin };
const RED_BG = 'FFFDE8E8', YEL_BG = 'FFFFF4CC', GREY_BG = 'FFEEF1F5', TOTAL_BG = 'FFE6EFFB';

// "2026-12-09" -> Date (UTC tengah malam) agar Excel menampilkan tanggal yang sama
const toDate = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
// "07:30" / "07:30:00" -> pecahan hari Excel
const toTime = (s) => { if (!s) return null; const [h, m] = String(s).split(':').map(Number); return (h * 60 + m) / 1440; };
const ymd = (d) => d.toISOString().slice(0, 10);
const col = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const fmtD = (s) => { const d = toDate(s); return `${String(d.getUTCDate()).padStart(2, '0')} ${BLN3[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };

function header(ws, row, titles, widths) {
  const r = ws.getRow(row);
  titles.forEach((t, i) => {
    const c = r.getCell(i + 1);
    c.value = t; c.font = { name: F, bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
    c.fill = fill(BLUE); c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = box;
  });
  r.height = 32;
  if (widths) widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
}
function body(ws, r0, r1, ncol, centerCols = []) {
  const cs = new Set(centerCols);
  for (let r = r0; r <= r1; r++) {
    const row = ws.getRow(r);
    for (let c = 1; c <= ncol; c++) {
      const cell = row.getCell(c);
      cell.font = { name: F, size: 10, ...(cell.font && cell.font.bold ? { bold: true } : {}) };
      cell.border = box;
      cell.alignment = { vertical: 'middle', horizontal: cs.has(c) ? 'center' : undefined };
    }
  }
}
const f = (formula, result) => ({ formula, result: result === undefined ? null : result });
const cf = (ws, ref, rules) => ws.addConditionalFormatting({ ref, rules });
const expr = (formula, bg, color, bold = true) => ({ type: 'expression', formulae: [formula], style: { fill: cfFill(bg), ...(color ? { font: { name: F, bold, color: { argb: color } } } : {}) } });
const eq = (val, bg) => ({ type: 'cellIs', operator: 'equal', formulae: [val], style: { fill: cfFill(bg) } });
const gt0 = (bg) => ({ type: 'cellIs', operator: 'greaterThan', formulae: ['0'], style: { fill: cfFill(bg) } });

/**
 * data: hasil rpc hr_export_absensi; parts: { ringkasan, rekap, detail, matriks, log }
 * Mengembalikan { blob, filename, sheets }.
 */
// lib: pustaka ExcelJS yang sudah dimuat (dipakai Edge Function laporan bulanan); di browser dimuat dari CDN.
export async function buildAbsensiXlsx(data, parts, filename, lib) {
  const ExcelJS = lib || await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  wb.creator = data.by || 'Absensi Mitra10 Pasar Baru';
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;
  const grace = Number(data.grace) || 5, brk = Number(data.break) || 60;
  const needDetail = parts.detail || parts.rekap || parts.ringkasan;
  const needRekap = parts.rekap || parts.ringkasan;

  // ---------- Info ----------
  const info = wb.addWorksheet('Info', { views: [{ showGridLines: false }] });
  info.getColumn(1).width = 30; info.getColumn(2).width = 40; info.getColumn(3).width = 56;
  info.getCell('A1').value = 'TARIKAN DATA ABSENSI – MITRA10 PASAR BARU';
  info.getCell('A1').font = { name: F, size: 14, bold: true, color: { argb: BLUE } };
  const bag = (data.depts && data.depts.length) ? data.depts.join(', ') : 'Semua bagian';
  const rows = [
    ['Jenis tarikan', data.jenis, 'Harian · Mingguan · Bulanan · Periode'],
    ['Tanggal awal', toDate(data.from), ''],
    ['Tanggal akhir', toDate(data.to), ''],
    ['Bagian', bag + (data.emp ? ` · ${data.emp}` : ''), ''],
    ['Ditarik oleh', data.by || '-', 'Tercatat di audit log aplikasi'],
    ['Waktu tarik', new Date(data.at || Date.now()).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }), ''],
    ['Toleransi terlambat (menit)', grace, 'Dari Pengaturan aplikasi; dipakai di kolom Terlambat'],
    ['Batas istirahat (menit)', brk, 'Istirahat lebih lama dari ini ditandai "Lewat batas"'],
  ];
  rows.forEach(([a, b, c], i) => {
    const r = info.getRow(4 + i);
    r.getCell(1).value = a; r.getCell(1).font = { name: F, size: 10, bold: true };
    r.getCell(2).value = b; r.getCell(2).font = { name: F, size: 10, color: { argb: 'FF0000FF' } };
    r.getCell(3).value = c; r.getCell(3).font = { name: F, size: 9, italic: true, color: { argb: MUTED } };
    [1, 2, 3].forEach((k) => { r.getCell(k).border = box; });
  });
  info.getCell('B5').numFmt = 'dd mmm yyyy'; info.getCell('B6').numFmt = 'dd mmm yyyy';
  info.getCell('A13').value = 'Kode status (kolom Kode di Detail Harian & Matriks)'; info.getCell('A13').font = { name: F, size: 10, bold: true };
  [['H', 'Hadir tepat waktu'], ['T', 'Hadir, terlambat lebih dari toleransi'], ['A', 'Tidak hadir tanpa approval'], ['C', 'Cuti (disetujui)'],
    ['S', 'Sakit (disetujui)'], ['I', 'Izin (disetujui)'], ['L', 'Libur sesuai jadwal'], ['M', 'Masuk saat libur / tanpa jadwal'],
    ['-', 'Belum ada jadwal'], ['(kosong)', 'Belum waktunya (tanggal/jam yang akan datang)']].forEach(([k, v], i) => {
    const r = info.getRow(14 + i);
    r.getCell(1).value = k; r.getCell(1).font = { name: F, size: 10, bold: true }; r.getCell(1).alignment = { horizontal: 'center' };
    r.getCell(2).value = v; r.getCell(2).font = { name: F, size: 10 };
    r.getCell(1).border = box; r.getCell(2).border = box;
  });

  const emps = data.employees || [];
  const days = data.days || [];
  const sheets = ['Info'];
  // Sheet dibuat sesuai urutan mockup; isinya diisi di bawah.
  const rs = parts.ringkasan ? wb.addWorksheet('Ringkasan', { views: [{ showGridLines: false }] }) : null;
  const rk = needRekap ? wb.addWorksheet('Rekap Karyawan', { views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }] }) : null;
  const dh = needDetail ? wb.addWorksheet('Detail Harian', { views: [{ state: 'frozen', xSplit: 4, ySplit: 1 }] }) : null;

  // ---------- Detail Harian ----------
  const last = days.length + 1, rl = emps.length + 1;
  const DH = "'Detail Harian'";
  if (needDetail) {
    header(dh, 1, ['Tanggal', 'Hari', 'NIK', 'Nama Karyawan', 'Bagian', 'Jabatan', 'Shift', 'Jam Mulai Shift', 'Jam Selesai Shift', 'Absen Masuk', 'Absen Pulang',
      'Terlambat (mnt)', 'Pulang Cepat (mnt)', 'Istirahat Keluar', 'Istirahat Kembali', 'Durasi Istirahat (mnt)', 'Istirahat Lewat Batas',
      'Jam Kerja Bersih', 'Dinas Luar (x)', 'Izin HP (x)', 'Kode', 'Sesuai Jadwal', 'Approval Atasan', 'Keterangan', 'Kunci'],
    [11, 8, 9, 22, 10, 12, 8, 9, 9, 9, 9, 10, 10, 9, 9, 10, 10, 9, 9, 8, 7, 9, 24, 30, 6]);
    days.forEach((x, i) => {
      const k = i + 2;
      const [d, nik, name, dept, jab, sh, st, en, cin, cout, bo, bb, bmin, dl, hp, code, appr, ket] = x;
      const vst = toTime(st), ven = toTime(en), vin = toTime(cin), vout = toTime(cout);
      const late = vin != null && vst != null ? (Math.round((vin - vst) * 1440) > grace ? Math.round((vin - vst) * 1440) : 0) : '';
      const early = vout != null && ven != null ? Math.max(0, Math.round((ven - vout) * 1440)) : '';
      const dur = bmin == null ? '' : Number(bmin);
      const work = vin != null && vout != null ? (((vout - vin) % 1) + 1) % 1 - (dur === '' ? 0 : dur / 1440) : '';
      const r = dh.getRow(k);
      const dt = toDate(d);
      r.values = [dt, HARI[dt.getUTCDay()], nik, name, dept || '-', jab, sh, vst, ven, vin, vout,
        f(`IF(OR(J${k}="",H${k}=""),"",IF(ROUND((J${k}-H${k})*1440,0)>Info!$B$10,ROUND((J${k}-H${k})*1440,0),0))`, late),
        f(`IF(OR(K${k}="",I${k}=""),"",MAX(0,ROUND((I${k}-K${k})*1440,0)))`, early),
        toTime(bo), toTime(bb), dur,
        f(`IF(P${k}="","",IF(P${k}>Info!$B$11,"Ya","Tidak"))`, dur === '' ? '' : dur > brk ? 'Ya' : 'Tidak'),
        f(`IF(OR(J${k}="",K${k}=""),"",MOD(K${k}-J${k},1)-IF(P${k}="",0,P${k}/1440))`, work),
        Number(dl) || 0, Number(hp) || 0, code,
        f(`IF(OR(U${k}="A",U${k}="T",U${k}="M"),"Tidak","Ya")`, ['A', 'T', 'M'].includes(code) ? 'Tidak' : 'Ya'),
        appr || '-', ket || '', f(`C${k}&"|"&TEXT(A${k},"yyyy-mm-dd")`, `${nik}|${d}`)];
      r.getCell(1).numFmt = 'dd/mm/yyyy';
      [8, 9, 10, 11, 14, 15].forEach((c) => { r.getCell(c).numFmt = 'hh:mm'; });
      r.getCell(18).numFmt = '[h]:mm';
    });
    body(dh, 2, last, 25, [2, 3, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]);
    dh.getColumn(25).hidden = true;
    dh.autoFilter = `A1:X${last}`;
    if (last >= 2) {
      cf(dh, `U2:U${last}`, [expr('OR(U2="A",U2="M")', RED_BG, 'FFA61B1B'), expr('U2="T"', YEL_BG, 'FF8A5A00')]);
      cf(dh, `Q2:Q${last}`, [eq('"Ya"', RED_BG)]);
      cf(dh, `V2:V${last}`, [eq('"Tidak"', RED_BG)]);
    }
    dh.getCell('L1').note = 'Menit terlambat hanya dihitung bila melebihi toleransi di Info!B10.';
    dh.getCell('P1').note = 'Total menit semua istirahat hari itu (scan Istirahat di tablet pintu).';
    dh.getCell('R1').note = 'Absen pulang – absen masuk – durasi istirahat.';
    sheets.push('Detail Harian');
  }
  const rng = (c) => `${DH}!$${c}$2:$${c}$${Math.max(last, 2)}`;

  // hitungan di JS untuk nilai tampilan rumus
  const by = {};
  days.forEach((x) => {
    const [, nik, , , , , st, en, cin, cout, , , bmin, dl, hp, code] = x;
    const o = by[nik] || (by[nik] = { total: 0, codes: {}, lateMin: 0, work: 0, brOver: 0, dl: 0, hp: 0, notOk: 0 });
    o.total++; o.codes[code] = (o.codes[code] || 0) + 1;
    const vin = toTime(cin), vout = toTime(cout), vst = toTime(st);
    if (vin != null && vst != null) { const m = Math.round((vin - vst) * 1440); if (m > grace) o.lateMin += m; }
    if (vin != null && vout != null) o.work += (((vout - vin) % 1) + 1) % 1 - (bmin == null ? 0 : bmin / 1440);
    if (bmin != null && bmin > brk) o.brOver++;
    o.dl += Number(dl) || 0; o.hp += Number(hp) || 0;
    if (['A', 'T', 'M'].includes(code)) o.notOk++;
  });
  const c = (o, k) => (o.codes[k] || 0);

  // ---------- Rekap Karyawan ----------
  if (needRekap) {
    header(rk, 1, ['NIK', 'Nama Karyawan', 'Bagian', 'Jabatan', 'Hari Terjadwal Kerja', 'Hadir', 'Terlambat (x)', 'Total Telat (mnt)', 'Tidak Hadir Tanpa Approval',
      'Cuti', 'Sakit', 'Izin', 'Libur', 'Masuk Saat Libur', '% Kehadiran', 'Total Jam Kerja', 'Istirahat Lewat Batas (x)', 'Dinas Luar (x)', 'Izin HP (x)', 'Tidak Sesuai Jadwal (x)'],
    [9, 22, 10, 12, 10, 8, 9, 9, 11, 7, 7, 7, 7, 9, 10, 10, 10, 9, 8, 10]);
    emps.forEach((e, i) => {
      const k = i + 2, o = by[e.nik] || { total: 0, codes: {}, lateMin: 0, work: 0, brOver: 0, dl: 0, hp: 0, notOk: 0 };
      const cnt = (code) => `COUNTIFS(${rng('C')},$A${k},${rng('U')},"${code}")`;
      const hadir = c(o, 'H') + c(o, 'T') + c(o, 'M');
      const sched = o.total - c(o, 'L') - c(o, 'M') - c(o, '-') - c(o, '');
      rk.getRow(k).values = [e.nik, e.name, e.department || '-', e.jab,
        f(`COUNTIFS(${rng('C')},$A${k})-M${k}-N${k}-${cnt('-')}-COUNTIFS(${rng('C')},$A${k},${rng('U')},"")`, sched),
        f(`${cnt('H')}+${cnt('T')}+${cnt('M')}`, hadir), f(cnt('T'), c(o, 'T')), f(`SUMIFS(${rng('L')},${rng('C')},$A${k})`, o.lateMin),
        f(cnt('A'), c(o, 'A')), f(cnt('C'), c(o, 'C')), f(cnt('S'), c(o, 'S')), f(cnt('I'), c(o, 'I')), f(cnt('L'), c(o, 'L')), f(cnt('M'), c(o, 'M')),
        f(`IF(E${k}=0,"",(F${k}-N${k})/E${k})`, sched ? (hadir - c(o, 'M')) / sched : ''),
        f(`SUMIFS(${rng('R')},${rng('C')},$A${k})`, o.work),
        f(`COUNTIFS(${rng('C')},$A${k},${rng('Q')},"Ya")`, o.brOver),
        f(`SUMIFS(${rng('S')},${rng('C')},$A${k})`, o.dl), f(`SUMIFS(${rng('T')},${rng('C')},$A${k})`, o.hp),
        f(`COUNTIFS(${rng('C')},$A${k},${rng('V')},"Tidak")`, o.notOk)];
      rk.getRow(k).getCell(15).numFmt = '0.0%'; rk.getRow(k).getCell(16).numFmt = '[h]:mm';
    });
    const tr = rl + 1, T = rk.getRow(tr);
    T.getCell(1).value = 'TOTAL';
    const colSum = (ci) => { let a = 0; for (let r = 2; r <= rl; r++) { const v = rk.getRow(r).getCell(ci).value; a += Number(v && v.result) || 0; } return a; };
    for (let ci = 5; ci <= 20; ci++) {
      const L = col(ci);
      if (ci === 15) T.getCell(ci).value = f(`IF(E${tr}=0,"",(F${tr}-N${tr})/E${tr})`, colSum(5) ? (colSum(6) - colSum(14)) / colSum(5) : '');
      else T.getCell(ci).value = f(`SUM(${L}2:${L}${rl})`, colSum(ci));
    }
    T.getCell(15).numFmt = '0.0%'; T.getCell(16).numFmt = '[h]:mm';
    body(rk, 2, tr, 20, Array.from({ length: 16 }, (_, i) => i + 5));
    for (let ci = 1; ci <= 20; ci++) { T.getCell(ci).font = { name: F, size: 10, bold: true }; T.getCell(ci).fill = fill(TOTAL_BG); }
    if (rl >= 2) { rk.autoFilter = `A1:T${rl}`; ['G', 'I', 'Q', 'T'].forEach((L) => cf(rk, `${L}2:${L}${rl}`, [gt0(RED_BG)])); }
    rk.getCell('O1').note = '(Hadir – Masuk saat libur) ÷ Hari terjadwal kerja. Cuti/Sakit/Izin dihitung tidak hadir dengan approval.';
    sheets.push('Rekap Karyawan');
  }

  // ---------- Ringkasan ----------
  if (parts.ringkasan) {
    rs.getCell('A1').value = 'Ringkasan per Bagian'; rs.getCell('A1').font = { name: F, size: 13, bold: true, color: { argb: BLUE } };
    rs.getCell('A2').value = `${fmtD(data.from)} – ${fmtD(data.to)} · ${data.jenis} · ${bag}`; rs.getCell('A2').font = { name: F, size: 10, color: { argb: MUTED } };
    header(rs, 4, ['Bagian', 'Jumlah Karyawan', 'Hari Terjadwal Kerja', 'Hadir', '% Kehadiran', 'Terlambat (x)', 'Tidak Hadir Tanpa Approval', 'Cuti/Sakit/Izin',
      'Istirahat Lewat Batas (x)', 'Dinas Luar (x)', 'Izin HP (x)', 'Tidak Sesuai Jadwal (x)'], [16, 11, 12, 9, 11, 11, 13, 11, 12, 10, 9, 12]);
    const RK = (L) => `'Rekap Karyawan'!$${L}$2:$${L}$${Math.max(rl, 2)}`;
    const depts = [...new Set(emps.map((e) => e.department || '-'))];
    const tot = [];
    depts.forEach((dname, i) => {
      const k = 5 + i;
      const sum = (L) => `SUMIFS(${RK(L)},${RK('C')},$A${k})`;
      const nE = emps.filter((e) => (e.department || '-') === dname).length;
      const ee = emps.filter((e) => (e.department || '-') === dname).map((e) => by[e.nik]).filter(Boolean);
      const S = (fn) => ee.reduce((a, o) => a + fn(o), 0);
      const sched = S((o) => o.total - c(o, 'L') - c(o, 'M') - c(o, '-') - c(o, '')), hadir = S((o) => c(o, 'H') + c(o, 'T') + c(o, 'M'));
      tot.push([nE, sched, hadir, S((o) => c(o, 'M')), S((o) => c(o, 'T')), S((o) => c(o, 'A')), S((o) => c(o, 'C') + c(o, 'S') + c(o, 'I')),
        S((o) => o.brOver), S((o) => o.dl), S((o) => o.hp), S((o) => o.notOk)]);
      const v = tot[tot.length - 1];
      rs.getRow(k).values = [dname, f(`COUNTIF(${RK('C')},$A${k})`, v[0]), f(sum('E'), v[1]), f(sum('F'), v[2]),
        f(`IF(C${k}=0,"",(D${k}-${sum('N')})/C${k})`, v[1] ? (v[2] - v[3]) / v[1] : ''), f(sum('G'), v[4]), f(sum('I'), v[5]),
        f(`${sum('J')}+${sum('K')}+${sum('L')}`, v[6]), f(sum('Q'), v[7]), f(sum('R'), v[8]), f(sum('S'), v[9]), f(sum('T'), v[10])];
    });
    const st = 5 + depts.length;
    const T = (i) => tot.reduce((a, v) => a + v[i], 0);
    const totVals = [T(0), T(1), T(2), T(1) ? (T(2) - T(3)) / T(1) : '', T(4), T(5), T(6), T(7), T(8), T(9), T(10)];
    rs.getRow(st).values = ['TOTAL', ...Array.from({ length: 11 }, (_, j) => {
      const L = col(j + 2);
      return j + 2 === 5 ? f(`IF(C${st}=0,"",(D${st}-SUM(${RK('N')}))/C${st})`, totVals[j]) : f(`SUM(${L}5:${L}${st - 1})`, totVals[j]);
    })];
    for (let r = 5; r <= st; r++) rs.getRow(r).getCell(5).numFmt = '0.0%';
    body(rs, 5, st, 12, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    for (let ci = 1; ci <= 12; ci++) { rs.getRow(st).getCell(ci).font = { name: F, size: 10, bold: true }; rs.getRow(st).getCell(ci).fill = fill(TOTAL_BG); }
    rs.getCell(`A${st + 2}`).value = 'Semua angka dihitung dengan rumus dari sheet Rekap Karyawan dan Detail Harian.';
    rs.getCell(`A${st + 2}`).font = { name: F, size: 9, italic: true, color: { argb: MUTED } };
    sheets.push('Ringkasan');
  }

  // ---------- Matriks Kehadiran (1 sheet per bulan) ----------
  if (parts.matriks) {
    const codeBy = {};
    days.forEach((x) => { codeBy[`${x[1]}|${String(x[0]).slice(0, 10)}`] = x[15]; });
    const start = toDate(data.from), end = toDate(data.to);
    const months = [];
    for (let m = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1)); m <= end; m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1))) months.push(m);
    months.forEach((m) => {
      const ds = [];
      for (let d = new Date(Math.max(m, start)); d <= end && d.getUTCMonth() === m.getUTCMonth(); d = new Date(d.getTime() + 864e5)) ds.push(new Date(d));
      const name = months.length > 1 ? `Matriks ${BLN3[m.getUTCMonth()]} ${m.getUTCFullYear()}` : 'Matriks Kehadiran';
      const mx = wb.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 3, ySplit: 4 }] });
      mx.getCell('A1').value = `Matriks Kehadiran · ${BULAN[m.getUTCMonth()]} ${m.getUTCFullYear()}`;
      mx.getCell('A1').font = { name: F, size: 13, bold: true, color: { argb: BLUE } };
      mx.getCell('A2').value = 'Kode: H hadir · T terlambat · A tidak hadir tanpa approval · C cuti · S sakit · I izin · L libur · M masuk saat libur · - belum ada jadwal';
      mx.getCell('A2').font = { name: F, size: 9, color: { argb: MUTED } };
      const n = ds.length, cH = 4 + n;
      header(mx, 4, ['NIK', 'Nama Karyawan', 'Bagian', ...ds, 'H', 'T', 'A', 'C/S/I', 'L'], [9, 22, 10, ...ds.map(() => 5.5), 6, 6, 6, 7, 6]);
      ds.forEach((d, i) => {
        mx.getRow(4).getCell(4 + i).numFmt = 'dd';
        const t = mx.getRow(3).getCell(4 + i); t.value = HARI[d.getUTCDay()].slice(0, 3);
        t.font = { name: F, size: 8, color: { argb: MUTED } }; t.alignment = { horizontal: 'center' };
      });
      const Lf = col(4), Ll = col(3 + n);
      emps.forEach((e, i) => {
        const k = 5 + i;
        const codes = ds.map((d) => codeBy[`${e.nik}|${ymd(d)}`] ?? '');
        const cnt = (x) => codes.filter((y) => y === x).length;
        const rg = `${Lf}${k}:${Ll}${k}`;
        mx.getRow(k).values = [e.nik, e.name, e.department || '-', ...codes,
          f(`COUNTIF(${rg},"H")`, cnt('H')), f(`COUNTIF(${rg},"T")`, cnt('T')), f(`COUNTIF(${rg},"A")`, cnt('A')),
          f(`COUNTIF(${rg},"C")+COUNTIF(${rg},"S")+COUNTIF(${rg},"I")`, cnt('C') + cnt('S') + cnt('I')), f(`COUNTIF(${rg},"L")`, cnt('L'))];
      });
      const ml = 4 + emps.length;
      body(mx, 5, ml, cH + 4, Array.from({ length: n + 5 }, (_, i) => i + 4));
      if (ml >= 5 && n) {
        const ref = `${Lf}5:${Ll}${ml}`;
        cf(mx, ref, [expr(`OR(${Lf}5="A",${Lf}5="M")`, RED_BG, 'FFA61B1B'), expr(`${Lf}5="T"`, YEL_BG, 'FF8A5A00'),
          expr(`OR(${Lf}5="L",${Lf}5="C",${Lf}5="S",${Lf}5="I")`, GREY_BG)]);
      }
      sheets.push(name);
    });
  }

  // ---------- Log Keluar-Masuk & Izin ----------
  if (parts.log) {
    const lg = wb.addWorksheet('Log Keluar-Masuk', { views: [{ state: 'frozen', ySplit: 1 }] });
    header(lg, 1, ['Tanggal', 'Jam Scan', 'NIK', 'Nama Karyawan', 'Bagian', 'Jenis Scan', 'Perangkat', 'Catatan'], [11, 9, 9, 22, 10, 18, 20, 32]);
    (data.logs || []).forEach((x, i) => {
      const r = lg.getRow(i + 2);
      r.values = [toDate(x[0]), toTime(x[1]), x[2], x[3], x[4], x[5], x[6], x[7] || ''];
      r.getCell(1).numFmt = 'dd/mm/yyyy'; r.getCell(2).numFmt = 'hh:mm';
    });
    const ll = (data.logs || []).length + 1;
    body(lg, 2, ll, 8, [1, 2, 3]);
    if (ll >= 2) { lg.autoFilter = `A1:H${ll}`; cf(lg, `A2:H${ll}`, [expr('$H2<>""', RED_BG)]); }
    sheets.push('Log Keluar-Masuk');

    const iz = wb.addWorksheet('Izin HP & Dinas Luar', { views: [{ state: 'frozen', xSplit: 4, ySplit: 1 }] });
    header(iz, 1, ['Kode', 'Tanggal', 'NIK', 'Nama Karyawan', 'Bagian', 'Jenis', 'Jam Mulai (izin)', 'Jam Selesai (izin)', 'Durasi Izin (mnt)', 'Alasan', 'Status',
      'Disetujui Oleh', 'Realisasi Keluar (scan)', 'Realisasi Kembali (scan)', 'Durasi Realisasi (mnt)', 'Lebih dari Izin (mnt)'],
    [9, 11, 9, 22, 10, 13, 10, 10, 9, 28, 16, 18, 11, 11, 10, 10]);
    (data.izin || []).forEach((x, i) => {
      const k = i + 2, r = iz.getRow(k);
      const [kode, d, nik, name, dept, jenis, mul, sel, alasan, status, appr, kel, kem] = x;
      const a = toTime(mul), b = toTime(sel), o = toTime(kel), p = toTime(kem);
      const dIz = a != null && b != null ? Math.round((b - a) * 1440) : '';
      const dRe = o != null && p != null ? Math.round((p - o) * 1440) : '';
      r.values = [kode, toDate(d), nik, name, dept, jenis, a, b, f(`IF(OR(G${k}="",H${k}=""),"",ROUND((H${k}-G${k})*1440,0))`, dIz),
        alasan, status, appr, o, p, f(`IF(OR(M${k}="",N${k}=""),"",ROUND((N${k}-M${k})*1440,0))`, dRe),
        f(`IF(OR(O${k}="",I${k}=""),"",MAX(0,O${k}-I${k}))`, dRe !== '' && dIz !== '' ? Math.max(0, dRe - dIz) : '')];
      r.getCell(2).numFmt = 'dd/mm/yyyy';
      [7, 8, 13, 14].forEach((ci) => { r.getCell(ci).numFmt = 'hh:mm'; });
    });
    const il = (data.izin || []).length + 1;
    body(iz, 2, il, 16, [1, 2, 3, 7, 8, 9, 13, 14, 15, 16]);
    if (il >= 2) {
      iz.autoFilter = `A1:P${il}`;
      cf(iz, `K2:K${il}`, [eq('"Tidak ada pengajuan"', RED_BG), eq('"Menunggu"', YEL_BG)]);
      cf(iz, `P2:P${il}`, [gt0(RED_BG)]);
    }
    iz.getCell('M1').note = 'Dari scan Dinas Luar di tablet pintu. Izin HP tidak punya scan.';
    sheets.push('Izin HP & Dinas Luar');
  }

  info.getCell('A31').value = `Isi file: ${wb.worksheets.map((w) => w.name).filter((n) => n !== 'Info').join(' · ')}`;
  info.getCell('A31').font = { name: F, size: 9, italic: true, color: { argb: MUTED } };
  info.getCell('A32').value = 'Angka di Ringkasan & Rekap memakai rumus dari Detail Harian. Matriks berisi kode per tanggal.';
  info.getCell('A32').font = { name: F, size: 9, italic: true, color: { argb: MUTED } };

  const buf = await wb.xlsx.writeBuffer();
  return { blob: typeof Blob !== 'undefined' ? new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) : null, buffer: buf, filename, sheets: wb.worksheets.map((w) => w.name) };
}
