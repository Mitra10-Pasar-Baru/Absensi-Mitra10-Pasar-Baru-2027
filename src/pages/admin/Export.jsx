import { useMemo, useState } from 'preact/hooks';
import { ChevronLeft, ChevronRight, FileSpreadsheet, FileCheck2, Share2, Download, Search, X } from 'lucide-preact';
import { useApp } from '../../app.jsx';
import { supabase, rpc, select } from '../../lib/supabase.js';
import { refresh } from '../../lib/query.js';
import { fmtDate, fmtDateTime, addDays, bagian } from '../../lib/fmt.js';
import { Bar, Card, Spinner, ErrorBox, useData, Page } from '../../components/ui.jsx';
import { buildAbsensiXlsx, loadExcelJS } from '../../lib/excelExport.js';

// Tarik data absensi ke Excel — hanya HR dan Store Manager (can_export dari database).

const JENIS = ['Harian', 'Mingguan', 'Bulanan', 'Periode'];
const BLN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const PARTS = [
  ['ringkasan', 'Ringkasan per bagian'],
  ['rekap', 'Rekap per karyawan'],
  ['detail', 'Detail harian'],
  ['matriks', 'Matriks kehadiran'],
  ['log', 'Log keluar-masuk & izin HP / dinas luar'],
];

const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const monday = (d) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return addDays(d, w === 0 ? -6 : 1 - w); };
const monthEnd = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
const shiftMonth = (m, n) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 10); };
const dmy = (d) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;

function range(jenis, s) {
  if (jenis === 'Harian') return [s.day, s.day];
  if (jenis === 'Mingguan') return [s.week, addDays(s.week, 6)];
  if (jenis === 'Bulanan') return [s.month, monthEnd(s.month)];
  return [s.from, s.to];
}
function fileName(jenis, from, to, depts, emp) {
  const per = jenis === 'Harian' ? dmy(from) : jenis === 'Bulanan' ? `${BLN[Number(from.slice(5, 7)) - 1]}-${from.slice(0, 4)}` : `${dmy(from)}_sd_${dmy(to)}`;
  const who = emp ? emp.nik : depts.length ? depts.join('-') : 'Semua';
  return `Absensi_${jenis}_${per}_${who}.xlsx`.replace(/[^A-Za-z0-9._-]/g, '');
}

function Step({ onClick, label, children }) {
  return <button type="button" class="btn btn-ghost btn-sm btn-square text-primary" onClick={onClick} aria-label={label}>{children}</button>;
}

export default function Export() {
  const { profile: p } = useApp();
  const today = p.today;
  const [jenis, setJenis] = useState('Bulanan');
  const [s, setS] = useState({ day: today, week: monday(today), month: today.slice(0, 7) + '-01', from: addDays(today, -30), to: today });
  const [depts, setDepts] = useState([]);
  const [emp, setEmp] = useState(null);
  const [q, setQ] = useState('');
  const [parts, setParts] = useState({ ringkasan: true, rekap: true, detail: true, matriks: true, log: true });
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState(null);
  const [done, setDone] = useState(null);

  const [emps] = useData(['export', 'emps'], () => select(supabase.from('employees').select('id,nik,name,department,zone,active').eq('lp_pintu', false).order('name')));
  const [hist, hErr, hReload] = useData(['export', 'history'], () => rpc('hr_export_history', { p_limit: 20 }));
  const allDepts = useMemo(() => [...new Set((emps || []).map((e) => bagian(e.department, e.zone)).filter(Boolean))].sort(), [emps]);
  const [from, to] = range(jenis, s);
  const nDays = dayDiff(from, to) + 1;
  const tooLong = nDays > 367;
  const bad = !from || !to || to < from;
  const nEmp = emp ? 1 : (emps || []).filter((e) => e.active && (!depts.length || depts.includes(bagian(e.department, e.zone)))).length;
  const [prev] = useData(['export', 'preview', from, to, depts.join(','), emp && emp.id],
    () => rpc('hr_export_preview', { p_from: from, p_to: to, p_depts: depts.length ? depts : null, p_emp: emp ? emp.id : null }),
    { enabled: !bad && !tooLong, staleTime: 60_000 });
  const found = q.trim() && emps ? emps.filter((e) => `${e.name} ${e.nik}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 6) : [];

  const togglePart = (k) => {
    const n = { ...parts, [k]: !parts[k] };
    if (k === 'detail' && !n.detail && (n.rekap || n.ringkasan)) return; // rekap & ringkasan dihitung dari detail
    if (k === 'rekap' && !n.rekap && n.ringkasan) return;
    if ((k === 'ringkasan' && n.ringkasan) || (k === 'rekap' && n.rekap)) { n.detail = true; if (n.ringkasan) n.rekap = true; }
    if (!Object.values(n).some(Boolean)) return;
    setParts(n);
  };
  const locked = (k) => (k === 'detail' && (parts.rekap || parts.ringkasan)) || (k === 'rekap' && parts.ringkasan);

  const download = async () => {
    setErr(null); setDone(null);
    try {
      setBusy('Mengambil data…');
      const [data] = await Promise.all([
        rpc('hr_export_absensi', { p_from: from, p_to: to, p_depts: depts.length ? depts : null, p_emp: emp ? emp.id : null, p_jenis: jenis }),
        loadExcelJS(),
      ]);
      setBusy('Menyusun file Excel…');
      const name = fileName(jenis, from, to, depts, emp);
      const out = await buildAbsensiXlsx(data, parts, name);
      const url = URL.createObjectURL(out.blob);
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setDone({ ...out, nEmp: data.employees.length, size: out.blob.size });
      refresh('export');
    } catch (e) { setErr(e.message || String(e)); }
    setBusy('');
  };
  const share = async () => {
    try {
      const file = new File([done.blob], done.filename, { type: done.blob.type });
      if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: done.filename });
      else { const u = URL.createObjectURL(done.blob); window.open(u, '_blank'); setTimeout(() => URL.revokeObjectURL(u), 60_000); }
    } catch { /* dibatalkan */ }
  };
  const open = () => { const u = URL.createObjectURL(done.blob); const a = document.createElement('a'); a.href = u; a.download = done.filename; a.click(); setTimeout(() => URL.revokeObjectURL(u), 60_000); };

  const seg = (
    <div class="grid grid-cols-4 gap-1 rounded-xl bg-base-200 p-1 text-sm" role="group" aria-label="Jenis tarikan">
      {JENIS.map((j) => <button type="button" aria-pressed={jenis === j} onClick={() => setJenis(j)} class={`rounded-lg py-2 ${jenis === j ? 'bg-base-100 font-bold text-primary shadow-sm' : ''}`}>{j}</button>)}
    </div>
  );
  const picker = jenis === 'Periode' ? (
    <>
      <div class="grid grid-cols-2 gap-2">
        <label class="text-xs text-base-content/60">Dari tanggal<input type="date" class="input mt-1 w-full" value={s.from} max={today} onInput={(e) => setS({ ...s, from: e.target.value })} /></label>
        <label class="text-xs text-base-content/60">Sampai tanggal<input type="date" class="input mt-1 w-full" value={s.to} min={s.from} max={today} onInput={(e) => setS({ ...s, to: e.target.value })} /></label>
      </div>
      <div class={`text-xs ${tooLong || bad ? 'text-error' : 'text-base-content/60'}`}>{bad ? 'Tanggal akhir harus setelah tanggal awal' : `${nDays} hari · maksimal 12 bulan per tarikan`}</div>
    </>
  ) : jenis === 'Harian' ? (
    <input type="date" class="input w-full" value={s.day} max={today} onInput={(e) => e.target.value && setS({ ...s, day: e.target.value })} aria-label="Tanggal" />
  ) : (
    <div class="flex items-center justify-between rounded-xl border border-base-300 bg-base-100 px-2 py-2">
      <Step label="Sebelumnya" onClick={() => setS(jenis === 'Mingguan' ? { ...s, week: addDays(s.week, -7) } : { ...s, month: shiftMonth(s.month, -1) })}><ChevronLeft size={22} /></Step>
      <span class="text-center">
        <b class="block">{jenis === 'Mingguan' ? `${fmtDate(from, { day: 'numeric', month: 'short' })} – ${fmtDate(to, { day: 'numeric', month: 'short', year: 'numeric' })}` : `${BULAN[Number(from.slice(5, 7)) - 1]} ${from.slice(0, 4)}`}</b>
        <span class="text-xs text-base-content/60">{fmtDate(from, { day: 'numeric', month: 'short' })} – {fmtDate(to, { day: 'numeric', month: 'short', year: 'numeric' })}{to > today ? ` · s.d. hari ini ${fmtDate(today, { day: 'numeric', month: 'short' })}` : ''}</span>
      </span>
      <Step label="Berikutnya" onClick={() => setS(jenis === 'Mingguan' ? { ...s, week: addDays(s.week, 7) } : { ...s, month: shiftMonth(s.month, 1) })}><ChevronRight size={22} /></Step>
    </div>
  );

  const form = (
    <div class="flex flex-col gap-3">
      <div><div class="mb-1.5 text-xs font-bold text-base-content/60">JENIS TARIKAN</div>{seg}</div>
      <div class="flex flex-col gap-1">{picker}</div>
      <div>
        <div class="mb-1.5 text-xs font-bold text-base-content/60">BAGIAN</div>
        <div class="flex flex-wrap gap-1.5">
          <button type="button" aria-pressed={!depts.length} onClick={() => setDepts([])} class={`btn btn-sm rounded-full ${!depts.length ? 'btn-primary' : 'btn-outline border-base-300'}`}>Semua</button>
          {allDepts.map((d) => {
            const on = depts.includes(d);
            return <button type="button" aria-pressed={on} onClick={() => setDepts(on ? depts.filter((x) => x !== d) : [...depts, d])} class={`btn btn-sm rounded-full ${on ? 'btn-primary' : 'btn-outline border-base-300'}`}>{d}</button>;
          })}
        </div>
      </div>
      <div>
        <div class="mb-1.5 text-xs font-bold text-base-content/60">KARYAWAN (OPSIONAL)</div>
        {emp ? (
          <div class="flex items-center justify-between rounded-xl border border-primary bg-primary/5 px-3 py-2"><span><b>{emp.name}</b> · {emp.nik}</span>
            <button type="button" class="btn btn-ghost btn-xs btn-square" onClick={() => setEmp(null)} aria-label="Hapus pilihan karyawan"><X size={16} /></button></div>
        ) : (<>
          <label class="input w-full"><Search size={16} class="opacity-50" /><input type="search" placeholder="Cari nama / NIK, kosongkan untuk semua" value={q} onInput={(e) => setQ(e.target.value)} /></label>
          {found.length > 0 && <ul class="menu mt-1 w-full rounded-box border border-base-300 bg-base-100 p-1">
            {found.map((e) => <li><button type="button" onClick={() => { setEmp(e); setQ(''); }}><b>{e.name}</b><span class="text-xs text-base-content/60">{e.nik} · {bagian(e.department, e.zone) || '–'}</span></button></li>)}
          </ul>}
        </>)}
      </div>
      <div>
        <div class="mb-1.5 text-xs font-bold text-base-content/60">ISI FILE</div>
        <div class="rounded-xl border border-base-300 bg-base-100 px-3 py-1">
          {PARTS.map(([k, l]) => (
            <label class="flex items-center gap-2 py-1.5 text-sm">
              <input type="checkbox" class="checkbox checkbox-sm checkbox-success" checked={parts[k]} disabled={locked(k)} onChange={() => togglePart(k)} />
              <span>{l}{locked(k) && <span class="text-xs text-base-content/50"> (dibutuhkan rekap)</span>}</span>
            </label>
          ))}
        </div>
      </div>
      <div class="rounded-xl bg-primary/10 px-3 py-2 text-sm text-primary">
        <b>{jenis} · {depts.length ? depts.join(', ') : 'Semua bagian'}{emp ? ` · ${emp.name}` : ''}</b>
        <div>{nEmp} karyawan · {nDays} hari · ± {(nEmp * nDays).toLocaleString('id-ID')} baris detail</div>
      </div>
      {err && <div role="alert" class="alert alert-error alert-soft text-sm">{err}</div>}
      <button type="button" class="btn btn-lg w-full border-0 bg-[#1f7a3f] text-white hover:bg-[#186431]" disabled={!!busy || tooLong || bad || !nEmp} onClick={download}>
        {busy ? <><span class="loading loading-spinner loading-sm" /> {busy}</> : <><Download size={20} /> Unduh Excel</>}
      </button>
      <p class="text-center text-xs text-base-content/50">Setiap tarikan tercatat di audit log</p>
    </div>
  );

  const doneCard = done && (
    <div class="rounded-2xl border-2 border-success bg-base-100 p-4">
      <div class="flex items-center gap-3">
        <div class="flex h-12 w-12 items-center justify-center rounded-xl bg-success/15 text-success"><FileCheck2 size={26} /></div>
        <div class="min-w-0"><b>File siap</b><div class="break-all text-xs text-base-content/60">{done.filename}</div></div>
      </div>
      <div class="mt-2 text-sm text-base-content/60">{done.nEmp} karyawan · {done.sheets.length} sheet · {Math.max(1, Math.round(done.size / 1024))} KB · tersimpan di folder Download</div>
      <div class="mt-3 grid grid-cols-2 gap-2">
        <button type="button" class="btn btn-primary" onClick={open}><FileSpreadsheet size={18} /> Unduh lagi</button>
        <button type="button" class="btn btn-soft btn-primary" onClick={share}><Share2 size={18} /> Bagikan</button>
      </div>
    </div>
  );

  const pct = (r) => (Number(r.terjadwal) ? `${((Number(r.hadir) / Number(r.terjadwal)) * 100).toLocaleString('id-ID', { maximumFractionDigits: 1 })}%` : '–');
  const tot = (prev || []).reduce((a, r) => { ['karyawan', 'terjadwal', 'hadir', 'terlambat', 'tidak_hadir', 'istirahat_lewat', 'dinas_luar'].forEach((k) => { a[k] = (a[k] || 0) + Number(r[k] || 0); }); return a; }, {});
  const preview = (
    <Card>
      <div class="flex flex-wrap items-baseline gap-2"><b>Pratinjau ringkasan</b>
        <span class="text-sm text-base-content/60">{fmtDate(from, { day: 'numeric', month: 'short' })} – {fmtDate(to, { day: 'numeric', month: 'short', year: 'numeric' })} · {depts.length ? depts.join(', ') : 'Semua bagian'}</span></div>
      {bad || tooLong ? <p class="py-2 text-sm text-error">Periode belum valid.</p> : !prev ? <Spinner /> : (
        <div class="overflow-x-auto">
          <table class="table table-sm">
            <thead><tr><th>Bagian</th><th>Karyawan</th><th>% Hadir</th><th>Terlambat</th><th>Tidak hadir</th><th>Istirahat lewat</th><th>Dinas luar</th></tr></thead>
            <tbody>
              {prev.map((r) => <tr><td class="font-semibold">{r.department}</td><td>{r.karyawan}</td><td>{pct(r)}</td><td>{r.terlambat}</td><td>{r.tidak_hadir}</td><td>{r.istirahat_lewat}</td><td>{r.dinas_luar}</td></tr>)}
              {prev.length > 1 && <tr class="font-bold"><td>Total</td><td>{tot.karyawan}</td><td>{pct(tot)}</td><td>{tot.terlambat}</td><td>{tot.tidak_hadir}</td><td>{tot.istirahat_lewat}</td><td>{tot.dinas_luar}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      <p class="text-xs text-base-content/50">Pratinjau ikut berubah saat periode atau bagian diganti. Angka lengkap ada di file Excel.</p>
    </Card>
  );

  const history = (
    <Card>
      <b>Riwayat tarikan</b>
      <ErrorBox error={hErr} onRetry={hReload} />
      {!hist ? <Spinner /> : hist.length ? hist.map((h) => {
        const d = h.detail || {};
        const per = d.dari === d.sampai ? fmtDate(d.dari) : `${fmtDate(d.dari, { day: 'numeric', month: 'short' })} – ${fmtDate(d.sampai, { day: 'numeric', month: 'short', year: 'numeric' })}`;
        return (
          <div class="flex justify-between gap-3 border-b border-base-200 py-2 text-sm last:border-0">
            <span><b>{d.jenis} · {per}</b><br /><span class="text-xs text-base-content/60">{d.bagian || 'Semua'}{d.karyawan ? ` · ${d.karyawan}` : ''} · {h.actor}</span></span>
            <span class="shrink-0 text-right text-xs text-base-content/60">{fmtDateTime(h.at)}</span>
          </div>
        );
      }) : <p class="py-3 text-sm text-base-content/50">Belum ada tarikan.</p>}
      <p class="text-xs text-base-content/50">Riwayat mencatat siapa, kapan, dan periode apa yang ditarik. File tidak disimpan di server: tarik ulang bila perlu data terbaru.</p>
    </Card>
  );

  return (
    <>
      <Bar title="Tarik data absensi" backTo="/menu" />
      <Page>
        {!emps ? <Spinner /> : (
          <div class="grid gap-4 md:grid-cols-[400px_1fr]">
            <div class="md:rounded-2xl md:border md:border-base-300 md:bg-base-100 md:p-4">{form}</div>
            <div class="flex flex-col gap-3">{doneCard}{preview}{history}</div>
          </div>
        )}
      </Page>
    </>
  );
}
