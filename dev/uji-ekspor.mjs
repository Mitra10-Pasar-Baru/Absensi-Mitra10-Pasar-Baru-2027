// Uji pembuat file Excel tarikan absensi di Node (dipakai GitHub Actions).
// node dev/uji-ekspor.mjs <folder-keluaran>
// Butuh paket exceljs terpasang (npm i --no-save exceljs@4.4.0).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
globalThis.window = { ExcelJS: require('exceljs') };
const { buildAbsensiXlsx } = await import('../src/lib/excelExport.js');

const out = process.argv[2] || 'uji-ekspor';
mkdirSync(out, { recursive: true });
const data = JSON.parse(readFileSync(new URL('./contoh-ekspor.json', import.meta.url), 'utf8'));

const cases = [
  ['lengkap.xlsx', { ringkasan: true, rekap: true, detail: true, matriks: true, log: true }],
  ['matriks-log.xlsx', { ringkasan: false, rekap: false, detail: false, matriks: true, log: true }],
  ['detail.xlsx', { ringkasan: false, rekap: false, detail: true, matriks: false, log: false }],
];
for (const [name, parts] of cases) {
  const r = await buildAbsensiXlsx(data, parts, name);
  writeFileSync(`${out}/${name}`, Buffer.from(r.buffer));
  // baca ulang untuk memastikan file valid
  const wb = new globalThis.window.ExcelJS.Workbook();
  await wb.xlsx.load(r.buffer);
  const names = wb.worksheets.map((w) => w.name);
  if (JSON.stringify(names) !== JSON.stringify(r.sheets)) throw new Error(`Urutan sheet tidak cocok: ${names}`);
  console.log(`${name}: ${names.join(' | ')} (${r.blob.size} byte)`);
}

// Template jadwal Excel (menu Upload jadwal): buat, lalu baca ulang seperti saat diupload.
{
  const { buildTemplate, readXlsx } = await import('../src/lib/scheduleTemplate.js');
  const shifts = Object.fromEntries([
    ['P', 'Pagi', '07:30:00', '15:30:00', true], ['S', 'Siang', '14:00:00', '22:00:00', true], ['M', 'Midle', '12:00:00', '20:00:00', true],
    ['LB', 'Lembur', '08:00:00', '17:00:00', true], ['L', 'Libur', null, null, false], ['C', 'Cuti', null, null, false],
    ['SK', 'Sakit', null, null, false], ['I', 'Izin', null, null, false],
  ].map(([code, name, start_time, end_time, is_work]) => [code, { code, name, start_time, end_time, is_work }]));
  const emps = [
    { id: 'a', nik: 'S10006-0000000510', name: 'ADINDA PUTRI SAIDA', department: 'Sales · ZONA 5', role_label: 'Staff' },
    { id: 'b', nik: 'S10006-0000000362', name: 'AGUS EFENDI', department: 'Sales · MOBILE', role_label: 'Staff' },
    { id: 'c', nik: '35884', name: 'Toby Raydiva', department: 'Sales · ZONA 5', role_label: 'Team Leader' },
  ];
  const info = { today: '2026-12-10', opens: '2026-12-29', closes: '2027-01-04', month: '2027-01-01' };
  const blob = await buildTemplate({ month: '2027-01-01', me: { name: 'Toby Raydiva', nik: '35884', role_label: 'Team Leader' }, scope: 'Sales · ZONA 5',
    emps, have: { 'a|2027-01-01': 'P', 'a|2027-01-02': 'S', 'b|2027-01-03': 'L' }, shifts,
    settings: [{ key: 'grace_minutes', value: '5' }, { key: 'break_minutes', value: '60' }], info });
  const buf = Buffer.from(await blob.arrayBuffer());
  writeFileSync(`${out}/template-jadwal.xlsx`, buf);
  const grid = await readXlsx({ arrayBuffer: async () => buf });
  const hi = grid.findIndex((r) => r && r[0] === 'NIK');
  if (hi < 0 || grid[hi][4] !== '1' || grid[hi + 2][4] !== 'P' || grid[hi + 2][5] !== 'S') throw new Error('Template jadwal tidak terbaca ulang dengan benar');
  console.log(`template-jadwal.xlsx: header baris ${hi + 1}, ${grid.length} baris, contoh ${grid[hi + 2].slice(0, 6).join(' | ')}`);
}
