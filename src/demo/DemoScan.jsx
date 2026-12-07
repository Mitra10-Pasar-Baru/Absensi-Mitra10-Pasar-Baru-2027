// MODE DEMO SAJA: kamera tidak tersedia di pratinjau, jadi pilih QR yang ingin "dipindai".
import { useEffect, useState } from 'preact/hooks';
import { QrCode } from 'lucide-preact';

const TYPE = { tukar_jadwal: 'tukar jadwal', cuti: 'cuti', sakit: 'sakit', izin: 'izin', koreksi_absen: 'koreksi absen', lembur: 'lembur' };

export function DemoScan({ kind, onPick }) {
  const [list, setList] = useState(null);
  const [sel, setSel] = useState('');
  const load = () => (import.meta.env.VITE_DEMO === '1' ? import('./backend.js') : Promise.reject(new Error('demo'))).then((m) => m.demoQrChoices()).then((d) => {
    const items = kind === 'employees'
      ? [...d.employees.map((e) => ({ v: e.qr_token, t: `${e.name} (${e.nik})` })), { v: 'QR-ASING-123', t: 'QR tidak dikenal' }]
      : d.requests.map((r) => ({ v: r.qr_token, t: `${r.name}: ${TYPE[r.type] || r.type}` }));
    setList(items);
    setSel((s) => (items.some((i) => i.v === s) ? s : (items[0] && items[0].v) || ''));
  });
  useEffect(() => { load(); }, [kind]);
  return (
    <div class="mt-2 rounded-box border border-warning bg-warning/10 p-3">
      <div class="mb-2 text-sm font-semibold">Simulasi scan QR</div>
      {list && !list.length
        ? <p class="text-sm text-base-content/70">Belum ada QR pengajuan aktif. Masuk sebagai pemohon, buka pengajuannya, lalu tekan "Tunjukkan QR".</p>
        : (
          <div class="flex gap-2">
            <select class="select select-sm flex-1" value={sel} onFocus={load} onChange={(e) => setSel(e.target.value)}>
              {(list || []).map((i) => <option key={i.v} value={i.v}>{i.t}</option>)}
            </select>
            <button class="btn btn-sm btn-primary" disabled={!sel} onClick={() => onPick(sel)}><QrCode size={16} /> Scan</button>
          </div>
        )}
    </div>
  );
}
