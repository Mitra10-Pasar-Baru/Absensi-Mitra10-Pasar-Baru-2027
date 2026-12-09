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
