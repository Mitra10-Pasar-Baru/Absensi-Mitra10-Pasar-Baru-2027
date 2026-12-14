// Template jadwal Excel (download) dan pembaca file Excel/CSV (upload) untuk menu Upload jadwal.
import { loadExcelJS } from './excelExport.js';
import { daysOfMonth, fmtMonth, fmtDate } from './fmt.js';

const HARI = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const COLORS = {
  P: ['DCE8FA', '0B4EA2'], S: ['FFF0D6', 'A86B00'], M: ['EDE4FA', '6A3FB5'], LB: ['FFE4CC', 'C2410C'],
  BTG: ['E0F2FE', '0369A1'], L: ['EEF1F5', '5D6B7C'], C: ['E2F3E7', '1C7A39'], SK: ['FDE2E2', 'C62828'], I: ['DDF3F1', '0F766E'],
};
const ORDER = ['P', 'S', 'M', 'LB', 'BTG', 'L', 'C', 'SK', 'I'];
const hm = (t) => (t ? String(t).slice(0, 5).replace(':', '.') : '–');
const colL = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

/**
 * Buat file Excel template. emps: [{id,nik,name,department,role_label}], have: {"empId|YYYY-MM-DD": code}
 */
export async function buildTemplate({ month, me, scope, emps, have, shifts, settings, info, heading, extra = [] }) {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  const days = daysOfMonth(month);
  const codes = [...ORDER.filter((c) => shifts[c]), ...Object.keys(shifts).filter((c) => !ORDER.includes(c))];
  const work = codes.filter((c) => shifts[c].is_work), off = codes.filter((c) => !shifts[c].is_work);
  const A = { name: 'Arial' };
  const thin = { style: 'thin', color: { argb: 'FFD5DBE3' } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const fill = (c) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + c } });

  const ws = wb.addWorksheet(`Jadwal ${fmtMonth(month)}`.slice(0, 31), { views: [{ state: 'frozen', xSplit: 4, ySplit: 8, zoomScale: 90 }] });
  ws.getCell('A1').value = heading || `TEMPLATE JADWAL KERJA · ${fmtMonth(month).toUpperCase()}`;
  ws.getCell('A1').font = { ...A, bold: true, size: 16, color: { argb: 'FF0B4EA2' } };
  ws.getCell('A2').value = `${me.role_label}: ${me.name} (${me.nik}) · ${scope || 'semua karyawan'} · ${emps.length} karyawan`;
  ws.getCell('A2').font = { ...A, size: 11 };
  ws.getCell('A3').value = `Upload dibuka ${fmtDate(info.opens, { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' })} 00.00 s/d ${fmtDate(info.closes, { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' })} 23.59 · Isi kode shift di sel kuning muda, pilih dari daftar (▼). Ketentuan lengkap di sheet "Ketentuan".`;
  ws.getCell('A3').font = { ...A, size: 10, color: { argb: 'FF5D6B7C' } };
  ws.getCell('A4').value = 'Kode: ' + codes.map((c) => `${c} ${shifts[c].name}${shifts[c].is_work && shifts[c].start_time ? ` ${hm(shifts[c].start_time)}–${hm(shifts[c].end_time)}` : ''}`).join(' · ');
  ws.getCell('A4').font = { ...A, size: 10, bold: true };
  extra.slice(0, 2).forEach((line, i) => { const c = ws.getCell(5 + i, 1); c.value = line; c.font = { ...A, size: 10, bold: i === 0, color: { argb: i === 0 ? 'FFA86B00' : 'FF5D6B7C' } }; });

  const HR = 7, R0 = 9, D0 = 5, sumc = D0 + days.length;
  ['NIK', 'Nama', 'Bagian', 'Jabatan'].forEach((h, i) => { ws.getCell(HR, i + 1).value = h; ws.mergeCells(HR, i + 1, HR + 1, i + 1); });
  days.forEach((d, j) => { ws.getCell(HR, D0 + j).value = Number(d.slice(8)); ws.getCell(HR + 1, D0 + j).value = HARI[new Date(d + 'T00:00:00Z').getUTCDay()]; });
  ['Hari kerja', 'Libur/cuti', 'Kosong'].forEach((h, k) => { ws.getCell(HR, sumc + k).value = h; ws.mergeCells(HR, sumc + k, HR + 1, sumc + k); });
  for (const r of [HR, HR + 1]) for (let c = 1; c <= sumc + 2; c++) {
    const cell = ws.getCell(r, c);
    const sun = c >= D0 && c < sumc && new Date(days[c - D0] + 'T00:00:00Z').getUTCDay() === 0;
    cell.font = { ...A, bold: true, size: 10, color: { argb: 'FFFFFFFF' } }; cell.fill = fill(sun ? 'C62828' : '0B4EA2');
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; cell.border = border;
  }
  const q = (arr) => `{${arr.map((c) => `"${c}"`).join(',')}}`;
  emps.forEach((e, i) => {
    const r = R0 + i;
    [e.nik, e.name, e.department || '', e.role_label || ''].forEach((v, k) => { const c = ws.getCell(r, k + 1); c.value = v; c.font = { ...A, size: 10 }; c.border = border; });
    days.forEach((d, j) => {
      const c = ws.getCell(r, D0 + j);
      const v = have[`${e.id}|${d}`]; if (v) c.value = v;
      const sun = new Date(d + 'T00:00:00Z').getUTCDay() === 0;
      c.fill = fill(sun ? 'FDF1F1' : 'FFFBEA'); c.border = border; c.alignment = { horizontal: 'center' }; c.font = { ...A, size: 10, bold: true };
      c.dataValidation = { type: 'list', allowBlank: true, formulae: [`"${codes.join(',')}"`], showErrorMessage: true, errorTitle: 'Kode tidak dikenal', error: `Pilih kode dari daftar: ${codes.join(', ')}` };
    });
    const rng = `${colL(D0)}${r}:${colL(sumc - 1)}${r}`;
    const vals = days.map((d) => have[`${e.id}|${d}`]);
    const res = [vals.filter((v) => work.includes(v)).length, vals.filter((v) => off.includes(v)).length, vals.filter((v) => !v).length];
    [`SUMPRODUCT(COUNTIF(${rng},${q(work)}))`, `SUMPRODUCT(COUNTIF(${rng},${q(off)}))`, `COUNTBLANK(${rng})`].forEach((f, k) => {
      const c = ws.getCell(r, sumc + k); c.value = { formula: f, result: res[k] }; c.font = { ...A, size: 10 }; c.alignment = { horizontal: 'center' }; c.border = border;
    });
  });
  const last = R0 + Math.max(emps.length, 1) - 1;
  const area = `${colL(D0)}${R0}:${colL(sumc - 1)}${last}`;
  ws.addConditionalFormatting({ ref: area, rules: codes.filter((c) => COLORS[c]).map((c, k) => ({
    type: 'expression', priority: k + 1, formulae: [`${colL(D0)}${R0}="${c}"`],
    style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FF' + COLORS[c][0] } }, font: { bold: true, color: { argb: 'FF' + COLORS[c][1] } } },
  })) });
  const cov = last + 2;
  ws.getCell(cov, 2).value = 'Jumlah orang per hari'; ws.getCell(cov, 2).font = { ...A, bold: true, size: 10, color: { argb: 'FF0B4EA2' } };
  codes.filter((c) => shifts[c].is_work || c === 'L').forEach((code, k) => {
    const r = cov + 1 + k;
    ws.getCell(r, 2).value = `${code} · ${shifts[code].name}`; ws.getCell(r, 2).font = { ...A, size: 10 };
    ws.getCell(r, 3).value = code; ws.getCell(r, 3).font = { ...A, size: 10, color: { argb: 'FF8A96A6' } };
    days.forEach((_, j) => {
      const col = colL(D0 + j), c = ws.getCell(r, D0 + j);
      c.value = { formula: `COUNTIF(${col}$${R0}:${col}$${last},$C${r})`, result: emps.filter((e) => have[`${e.id}|${days[j]}`] === code).length }; c.numFmt = '0;-0;""'; c.font = { ...A, size: 9 }; c.alignment = { horizontal: 'center' };
    });
  });
  ws.getCell(cov + 8, 2).value = 'Kotak kuning muda = isi kode shift. Kolom & baris abu-abu dihitung otomatis, jangan diubah. Sel kosong tidak mengubah jadwal.';
  ws.getCell(cov + 8, 2).font = { ...A, size: 9, italic: true, color: { argb: 'FF5D6B7C' } };
  ws.getColumn(1).width = 20; ws.getColumn(2).width = 26; ws.getColumn(3).width = 16; ws.getColumn(4).width = 12;
  days.forEach((_, j) => { ws.getColumn(D0 + j).width = 4.6; });
  for (let k = 0; k < 3; k++) ws.getColumn(sumc + k).width = 9;

  const k = wb.addWorksheet('Ketentuan');
  k.getCell('A1').value = 'KETENTUAN JADWAL'; k.getCell('A1').font = { ...A, bold: true, size: 16, color: { argb: 'FF0B4EA2' } };
  k.getCell('A2').value = `Sesuai pengaturan aplikasi Absensi Mitra10 Pasar Baru per ${fmtDate(info.today, { day: 'numeric', month: 'long', year: 'numeric' })}.`;
  k.getCell('A2').font = { ...A, size: 10, color: { argb: 'FF5D6B7C' } };
  ['Kode', 'Nama shift', 'Jam mulai', 'Jam selesai', 'Jenis'].forEach((h, i) => {
    const c = k.getCell(4, i + 1); c.value = h; c.font = { ...A, bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = fill('0B4EA2'); c.border = border; c.alignment = { horizontal: 'center' };
  });
  codes.forEach((code, i) => {
    const s = shifts[code], r = 5 + i, [bg, fg] = COLORS[code] || ['FFFFFF', '1B2430'];
    [code, s.name, s.is_work ? hm(s.start_time) : '–', s.is_work ? hm(s.end_time) : '–', s.is_work ? 'Kerja' : 'Tidak kerja'].forEach((v, j) => {
      const c = k.getCell(r, j + 1); c.value = v; c.border = border; c.alignment = { horizontal: j === 1 ? 'left' : 'center' };
      c.font = { ...A, size: 11, bold: j === 0, color: { argb: 'FF' + (j === 0 ? fg : '1B2430') } };
    });
    k.getCell(r, 1).fill = fill(bg);
  });
  const set = (key, d) => (settings.find((x) => x.key === key) || {}).value || d;
  const rules = [
    ['Aturan absen'], ['Toleransi telat', `${set('grace_minutes', 5)} menit setelah jam mulai shift`],
    ['Batas istirahat', `${set('break_minutes', 60)} menit (lewat batas diumumkan di tablet pintu)`], ['Scan ganda diabaikan', `dalam ${set('duplicate_minutes', 2)} menit`],
    [], ['Aturan upload'],
    ['Jendela upload', `H-3 s/d H+3 dari tanggal 1: ${fmtDate(info.opens, { day: 'numeric', month: 'short', year: 'numeric' })} 00.00 – ${fmtDate(info.closes, { day: 'numeric', month: 'short', year: 'numeric' })} 23.59`],
    ['Yang bisa diupload', 'Hanya karyawan di daftar sheet jadwal (zona Anda; Sales MOBILE oleh atasan langsungnya)'],
    ['Sel kosong', 'Tidak mengubah jadwal yang sudah ada'], ['Tanggal yang sudah lewat', 'Tidak diubah, absen yang sudah tercatat tetap'],
    ['Setelah upload', 'Langsung berlaku dan terlihat oleh karyawan'], ['Perubahan setelah ditutup', 'Lewat pengajuan tukar jadwal di aplikasi'],
    [], ['Cara mengisi'], ['1.', 'Isi kode shift di sheet jadwal (pilih dari daftar ▼)'], ['2.', 'Cek kolom Hari kerja / Kosong dan baris Jumlah orang per hari'],
    ['3.', 'Simpan file (tetap format Excel .xlsx)'], ['4.', 'Aplikasi Absensi → Menu → Upload jadwal → pilih file ini'],
  ];
  rules.forEach((row, i) => {
    const r = 6 + codes.length + i;
    if (row.length === 1) { k.getCell(r, 1).value = row[0]; k.getCell(r, 1).font = { ...A, bold: true, size: 12, color: { argb: 'FF0B4EA2' } }; return; }
    if (!row.length) return;
    k.getCell(r, 1).value = row[0]; k.getCell(r, 1).font = { ...A, size: 11, bold: !row[0].endsWith('.') };
    k.getCell(r, 2).value = row[1]; k.getCell(r, 2).font = { ...A, size: 11 };
  });
  [26, 70, 11, 11, 12].forEach((w, i) => { k.getColumn(i + 1).width = w; });

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// Baca file Excel menjadi tabel 2D berisi teks (sheet pertama).
export async function readXlsx(file) {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets[0];
  const grid = [];
  ws.eachRow({ includeEmpty: true }, (row, r) => {
    const out = [];
    row.eachCell({ includeEmpty: true }, (cell, c) => {
      let v = cell.value;
      if (v && typeof v === 'object') {
        if (v instanceof Date) v = v.toISOString().slice(0, 10);
        else if ('result' in v) v = v.result;
        else if ('richText' in v) v = v.richText.map((t) => t.text).join('');
        else if ('text' in v) v = v.text;
      }
      out[c - 1] = v == null ? '' : String(v);
    });
    grid[r - 1] = out;
  });
  return Array.from(grid, (r) => r || []);
}

function csvSplit(line, sep) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === sep) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out.map((s) => s.trim());
}

// Baca tabel (dari CSV atau Excel) -> { rows: [{nik, name, days:{date:code}, errors:[], past:n}], fileErrors: [] }
export function parseGrid(grid, info, month, shiftCodes) {
  const hi = grid.findIndex((r) => r && r.some((c) => /^nik$/i.test(String(c || '').trim())));
  if (hi < 0) return { rows: [], fileErrors: ['Kolom "NIK" tidak ditemukan. Pakai template dari tombol Download.'] };
  const head = grid[hi].map((c) => String(c || '').trim());
  const iNik = head.findIndex((h) => /^nik$/i.test(h));
  const iName = head.findIndex((h) => /^nama$/i.test(h));
  const days = daysOfMonth(month);
  const cols = head.map((h) => {
    if (/^\d{4}-\d{2}-\d{2}/.test(h)) return days.includes(h.slice(0, 10)) ? h.slice(0, 10) : 'luar';
    if (/^\d{1,2}$/.test(h) && Number(h) >= 1 && Number(h) <= days.length) return days[Number(h) - 1];
    return null;
  });
  const fileErrors = [];
  if (cols.includes('luar')) fileErrors.push(`Ada kolom tanggal di luar ${fmtMonth(month)}; kolom itu diabaikan.`);
  if (!cols.some((c) => c && c !== 'luar')) return { rows: [], fileErrors: ['Tidak ada kolom tanggal. Pakai template dari tombol Download.'] };
  const scope = Object.fromEntries(info.employees.map((e) => [e.nik.toUpperCase(), e]));
  const seen = new Set();
  const rows = grid.slice(hi + 1).map((c) => {
    c = c || [];
    const nik = String(c[iNik] || '').trim();
    if (!nik) return null;
    const e = scope[nik.toUpperCase()];
    const r = { nik: e ? e.nik : nik, name: e ? e.name : (c[iName] || '–'), dept: e && e.department, days: {}, errors: [], past: 0 };
    if (!e) r.errors.push(`NIK ${nik} bukan karyawan yang jadwalnya bisa Anda isi`);
    if (seen.has(nik.toUpperCase())) r.errors.push('NIK ini muncul lebih dari sekali');
    seen.add(nik.toUpperCase());
    cols.forEach((d, i) => {
      if (!d || d === 'luar') return;
      const v = String(c[i] || '').trim().toUpperCase();
      if (!v) return;
      if (!shiftCodes.includes(v)) { r.errors.push(`Tgl ${Number(d.slice(8))}: kode "${c[i]}" tidak dikenal`); return; }
      if (d < info.today) { r.past++; return; }
      r.days[d] = v;
    });
    return r;
  }).filter(Boolean);
  return { rows, fileErrors };
}

export function csvGrid(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const first = lines.find((l) => /nik/i.test(l)) || lines[0];
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  return lines.map((l) => csvSplit(l, sep));
}

