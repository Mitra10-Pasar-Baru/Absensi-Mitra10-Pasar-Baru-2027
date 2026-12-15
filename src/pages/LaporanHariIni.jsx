import { useState } from 'preact/hooks';
import { RefreshCw, ChevronDown, ChevronRight, X } from 'lucide-preact';
import { rpc } from '../lib/supabase.js';
import { REQ_LABEL } from '../lib/fmt.js';
import { Bar, Card, Avatar, Spinner, ErrorBox, Empty, useData, Page, useJarakJauh } from '../components/ui.jsx';
import { KetSheet, KET } from './BelumDatang.jsx';
import { useApp } from '../app.jsx';

const TILE = {
  sesuai: ['Sesuai jadwal', 'bg-success/10 text-success', 'outline-success'],
  terlambat: ['Terlambat', 'bg-warning/15 text-warning-content', 'outline-warning'],
  belum: ['Belum scan', 'bg-error/10 text-error', 'outline-error'],
  tukar: ['Tukar shift', 'bg-info/10 text-info', 'outline-info'],
};
const SUB = { sakit: ['Sakit', 'text-secondary'], izin: ['Izin', 'text-secondary'], tanpa_ket: ['Tanpa ket.', 'text-error'], belum_diisi: ['Belum diisi TL', 'text-base-content/60'] };

function Person({ r, onKet }) {
  let lbl, cls, sub;
  if (r.cat === 'belum') {
    if (r.reason) { lbl = KET[r.reason][0].toLowerCase(); cls = KET[r.reason][2]; sub = `Ket. ${r.note_by} ${r.note_at}${r.note ? ` · "${r.note}"` : ''}`; }
    else if (r.req_id) { lbl = 'pengajuan menunggu'; cls = 'badge-warning'; sub = `Pengajuan ${(REQ_LABEL[r.req_type] || r.req_type).toLowerCase()} menunggu approval`; }
    else { lbl = 'belum ada keterangan'; cls = 'badge-ghost'; sub = r.notified ? `Notifikasi ke ${r.notified} · belum diisi` : (r.last || 'Belum pernah absen'); }
  } else if (r.cat === 'terlambat') { lbl = `telat ${r.late} mnt`; cls = 'badge-warning'; sub = `Masuk ${r.in}`; }
  else { lbl = 'sesuai'; cls = 'badge-success'; sub = `Masuk ${r.in}`; }
  return (
    <div class="flex items-start gap-3 border-b border-base-200 py-2.5 last:border-0">
      <Avatar name={r.name} size={32} />
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5"><b class="text-sm">{r.name}</b><span class={`badge badge-sm badge-soft h-auto whitespace-normal ${cls}`}>{lbl}</span></div>
        <div class="text-xs text-base-content/60">{r.bagian || '-'} · {r.shift} {r.start.replace(':', '.')}{r.cat === 'belum' ? ` · telat ${r.telat_now} mnt` : ''}</div>
        <div class={`text-xs ${r.reason === 'tanpa_ket' ? 'text-error' : r.reason ? 'text-secondary' : 'text-base-content/60'}`}>{sub}</div>
        {r.cat === 'belum' && onKet && <button class="link link-primary mt-0.5 text-xs font-semibold" onClick={() => onKet(r)}>{r.reason ? 'Ubah keterangan' : 'Beri keterangan'}</button>}
      </div>
    </div>
  );
}

function Swap({ s }) {
  const ok = s.swap.status === 'approved';
  return (
    <div class="flex items-start gap-3 border-b border-base-200 py-2.5 last:border-0">
      <Avatar name={s.name} size={32} />
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5"><b class="text-sm">{s.name}</b><span class={`badge badge-sm badge-soft h-auto whitespace-normal ${ok ? 'badge-success' : 'badge-warning'}`}>{ok ? 'disetujui' : 'belum approval'}</span></div>
        <div class="text-xs text-base-content/60">{s.bagian || '-'} · <b class="text-base-content">{s.swap.from || '?'} → {s.swap.to}</b>{s.in ? ` · masuk ${s.in}` : ''}</div>
        {s.swap.reason && <div class="text-xs text-base-content/60">"{s.swap.reason}"</div>}
        {!ok && <div class="text-xs text-warning-content">Masih dihitung jadwal asli. Menunggu {s.swap.approver || 'atasan'}.</div>}
      </div>
    </div>
  );
}

function Section({ title, n, cls, open, onToggle, children }) {
  return (
    <Card>
      <button class="flex w-full items-center justify-between" onClick={onToggle}>
        <b class={`text-sm ${cls}`}>{title} · {n}</b>{open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
      </button>
      {open && (n ? <div class="mt-1">{children}</div> : <p class="py-2 text-xs text-base-content/60">Tidak ada.</p>)}
    </Card>
  );
}

/** Laporan ringkasan absensi hari berjalan (TL: timnya, Manager: bagiannya, HR/SM: semua). */
export default function LaporanHariIni({ query = {} }) {
  const { profile: p } = useApp();
  const jauh = useJarakJauh(p.role);
  const [jam, setJam] = useState(query.jam || null);
  const [filter, setFilter] = useState(null); // sesuai|terlambat|belum|tukar|sakit|izin|tanpa_ket|belum_diisi
  const [open, setOpen] = useState({ belum: true, tukar: true, terlambat: true, sesuai: false });
  const [ket, setKet] = useState(null);
  const [d, err, reload, , q] = useData(['ringkasan', jam], () => rpc('daily_summary', { p_jam: jam }), { refetchInterval: 60_000 });
  const c = d ? d.count : {};
  const rows = d ? d.rows : [];
  const pick = (k) => setFilter(filter === k ? null : k);
  const tm = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }).replace(':', '.');
  const tl = d && d.shifts.find((s) => s.jam === jam);

  const list = !filter ? null : filter === 'tukar' ? null
    : rows.filter((r) => (['sesuai', 'terlambat', 'belum'].includes(filter) ? r.cat === filter
      : r.cat === 'belum' && (filter === 'belum_diisi' ? !r.reason : r.reason === filter)));
  const fTitle = filter && (TILE[filter] ? TILE[filter][0] : SUB[filter][0]);
  const fCount = filter === 'tukar' ? c.tukar : list ? list.length : 0;

  return (
    <>
      <Bar title="Laporan hari ini" backTo="#/" right={<button class="btn btn-ghost btn-sm btn-square" aria-label="Muat ulang" onClick={reload}><RefreshCw size={18} class={q && q.isFetching ? 'animate-spin' : ''} /></button>} />
      <Page>
        <ErrorBox error={err} onRetry={reload} />
        {!d ? <Spinner /> : (<>
          <div class="mb-2 flex gap-1.5 overflow-x-auto pb-1">
            {d.shifts.filter((s) => s.started).map((s) => (
              <button class={`btn btn-sm shrink-0 ${jam === s.jam ? 'btn-primary' : 'btn-outline border-base-300'}`} onClick={() => { setJam(s.jam); setFilter(null); }}>{s.name} {s.jam.replace(':', '.')}</button>
            ))}
            <button class={`btn btn-sm shrink-0 ${!jam ? 'btn-primary' : 'btn-outline border-base-300'}`} onClick={() => { setJam(null); setFilter(null); }}>Semua</button>
          </div>
          <div class="mb-2 text-xs text-base-content/60">{tl ? `Shift ${tl.name} ${tl.jam.replace(':', '.')} · ` : 'Semua shift yang sudah mulai · '}diperbarui {tm} · {c.terjadwal} terjadwal</div>
          {!c.terjadwal ? <Empty>Belum ada shift yang mulai hari ini.</Empty> : (<>
            <div class="grid grid-cols-4 gap-1.5">
              {Object.entries(TILE).map(([k, [t, cl, ol]]) => (
                <button class={`rounded-xl px-1 py-2 text-center ${cl} ${filter === k ? `outline-[3px] -outline-offset-[3px] ${ol}` : ''}`} aria-pressed={filter === k} onClick={() => pick(k)}>
                  <b class="block text-xl leading-tight">{c[k]}</b><span class="text-[10.5px] font-semibold">{t}</span>
                </button>
              ))}
            </div>
            {c.belum > 0 && (
              <div class="mt-2 grid grid-cols-4 gap-1 rounded-box border border-base-300 bg-base-100 p-1.5 text-center text-[11px]">
                {Object.entries(SUB).map(([k, [t, cl]]) => (
                  <button class={`rounded-lg py-1 ${filter === k ? 'bg-base-200 outline-2 -outline-offset-2 outline-base-content/30' : ''}`} aria-pressed={filter === k} onClick={() => pick(k)}>
                    <b class={`block text-[15px] ${cl}`}>{c[k]}</b>{t}
                  </button>
                ))}
              </div>
            )}
            <div class="my-2 text-xs text-base-content/60">Tidak dihitung: {c.cuti_sakit_izin} cuti/sakit/izin · {c.dinas_luar} dinas luar · {c.libur} libur</div>

            {filter ? (<>
              <div class="mb-2 flex items-center justify-between"><b class="text-sm">{fTitle} · {fCount}</b>
                <button class="btn btn-ghost btn-xs text-primary" onClick={() => setFilter(null)}><X size={14} /> Tampilkan semua</button></div>
              <Card>{filter === 'tukar' ? (d.swaps.length ? d.swaps.map((s) => <Swap s={s} />) : <p class="text-xs text-base-content/60">Tidak ada.</p>)
                : list.length ? list.map((r) => <Person r={r} onKet={setKet} />) : <p class="text-xs text-base-content/60">Tidak ada.</p>}</Card>
            </>) : (<>
              <Section title="Belum datang / belum scan" n={c.belum} cls="text-error" open={open.belum} onToggle={() => setOpen({ ...open, belum: !open.belum })}>
                {rows.filter((r) => r.cat === 'belum').map((r) => <Person r={r} onKet={setKet} />)}</Section>
              <Section title="Tukar shift" n={c.tukar} cls="text-info" open={open.tukar} onToggle={() => setOpen({ ...open, tukar: !open.tukar })}>
                {d.swaps.map((s) => <Swap s={s} />)}</Section>
              <Section title="Terlambat" n={c.terlambat} cls="text-warning-content" open={open.terlambat} onToggle={() => setOpen({ ...open, terlambat: !open.terlambat })}>
                {rows.filter((r) => r.cat === 'terlambat').map((r) => <Person r={r} />)}</Section>
              <Section title="Sesuai jadwal" n={c.sesuai} cls="text-success" open={open.sesuai} onToggle={() => setOpen({ ...open, sesuai: !open.sesuai })}>
                {rows.filter((r) => r.cat === 'sesuai').map((r) => <Person r={r} />)}</Section>
            </>)}

            {d.bagian.length > 1 && (
              <Card class="hidden md:block">
                <b class="text-sm">Per bagian</b>
                <table class="table table-sm mt-1">
                  <thead><tr><th>Bagian</th><th class="text-center">Terjadwal</th><th class="text-center">Sesuai</th><th class="text-center">Terlambat</th><th class="text-center">Belum scan</th><th class="text-center">Tukar shift</th><th class="text-center">% tepat waktu</th></tr></thead>
                  <tbody>{d.bagian.map((b) => (
                    <tr><td class="font-semibold">{b.bagian}</td><td class="text-center">{b.terjadwal}</td><td class="text-center font-bold text-success">{b.sesuai}</td>
                      <td class={`text-center ${b.terlambat ? 'bg-warning/15 font-bold' : ''}`}>{b.terlambat}</td><td class={`text-center ${b.belum ? 'bg-error/10 font-bold text-error' : ''}`}>{b.belum}</td>
                      <td class={`text-center ${b.tukar ? 'bg-info/10 font-bold text-info' : ''}`}>{b.tukar}</td><td class="text-center">{b.terjadwal ? Math.round((b.sesuai * 100) / b.terjadwal) : 0}%</td></tr>
                  ))}</tbody>
                </table>
              </Card>
            )}
          </>)}
        </>)}
      </Page>
      {ket && <KetSheet m={ket} needScan={!jauh} onClose={() => setKet(null)} onDone={() => { setKet(null); reload(); }} />}
    </>
  );
}
