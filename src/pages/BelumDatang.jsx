import { useState } from 'preact/hooks';
import { AlarmClock, RefreshCw } from 'lucide-preact';
import { rpc, errMsg } from '../lib/supabase.js';
import { refresh } from '../lib/query.js';
import { REQ_LABEL } from '../lib/fmt.js';
import { Bar, Card, Avatar, Spinner, ErrorBox, Empty, useData, Page, Sheet, Busy, toast } from '../components/ui.jsx';
import Scanner from '../components/Scanner.jsx';

const STATUS = { cuti: 'cuti disetujui', sakit: 'sakit disetujui', izin: 'izin disetujui', 'dinas luar': 'dinas luar' };
export const KET = {
  sakit: ['Sakit', '🤒', 'badge-secondary'],
  izin: ['Izin', '📝', 'badge-secondary'],
  tanpa_ket: ['Tanpa keterangan', '❔', 'badge-error'],
};
const jamTxt = (t) => (t ? new Date(t).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }).replace(':', '.') : '');

/** Sheet: pilih keterangan (sakit / izin / tanpa keterangan) untuk karyawan yang belum scan masuk. */
export function KetSheet({ m, initial, needScan, onClose, onDone }) {
  const [reason, setReason] = useState(initial || m.reason || null);
  const [note, setNote] = useState(m.note || '');
  const [scan, setScan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const save = async (card, r = reason) => {
    setBusy(true); setMsg(null);
    try {
      await rpc('tl_note_set', { p_emp: m.id, p_reason: r, p_note: note || null, p_card: card || null });
      toast(r === 'hapus' ? `Keterangan ${m.name} dihapus` : `Keterangan ${m.name}: ${KET[r][0]}`, 'success'); refresh('belum-datang', 'ringkasan'); onDone();
    } catch (e) { setMsg(errMsg(e)); }
    setBusy(false);
  };
  const scanNeeded = needScan && (reason === 'sakit' || reason === 'izin');
  return (
    <Sheet title={`Keterangan untuk ${m.name}`} onClose={onClose}>
      {scan ? (<>
        <Scanner camera="user" onScan={(t) => !busy && save(t)} paused={busy} hint="Arahkan ke QR di ID card Anda" height={300} />
        {msg && <div role="alert" class="alert alert-error alert-soft mt-3 text-sm">{msg}</div>}
        <button class="btn btn-ghost mt-2 w-full" disabled={busy} onClick={() => { setScan(false); setMsg(null); }}>Kembali</button>
      </>) : (<>
        <div class="text-xs text-base-content/60">{m.bagian} · Shift {m.shift} {m.start.replace(':', '.')}</div>
        <div class="my-3 grid grid-cols-3 gap-2">
          {Object.entries(KET).map(([k, [t, ic]]) => (
            <button type="button" class={`btn btn-sm h-auto py-2 ${reason === k ? (k === 'tanpa_ket' ? 'btn-error' : 'btn-secondary') : 'btn-outline'}`} onClick={() => setReason(k)}>{ic} {t}</button>
          ))}
        </div>
        <label class="text-xs font-semibold">Catatan (opsional)
          <input class="input mt-1 w-full" maxLength={120} value={note} placeholder="mis. demam, kabar via WA" onInput={(e) => setNote(e.currentTarget.value)} />
        </label>
        <div class="mt-3 rounded-box bg-base-200 p-3 text-xs leading-relaxed">
          <b>Sakit / Izin</b> = persetujuan Anda. Hari ini tercatat S / I, tidak dihitung alpa.<br /><b>Tanpa keterangan</b> = tercatat A (alpa).
          {needScan && <><br />Sakit / Izin wajib scan ID card Anda.</>}
        </div>
        {msg && <div role="alert" class="alert alert-error alert-soft mt-3 text-sm">{msg}</div>}
        <button class="btn btn-primary mt-3 w-full" disabled={!reason || busy} onClick={() => (scanNeeded ? setScan(true) : save(null))}>
          <Busy busy={busy}>{scanNeeded ? 'Simpan · scan ID card Anda' : 'Simpan'}</Busy>
        </button>
        {m.reason && <button class="btn btn-ghost btn-sm mt-1 w-full" disabled={busy} onClick={() => save(null, 'hapus')}>Hapus keterangan</button>}
      </>)}
    </Sheet>
  );
}

/** Karyawan yang belum scan masuk di shift yang sudah mulai hari ini (dibuka dari notifikasi). */
export default function BelumDatang({ query = {} }) {
  const jam = query.jam || null;
  const [d, err, reload, , q] = useData(['belum-datang', jam], () => rpc('late_list', { p_jam: jam }), { refetchInterval: 60_000 });
  const [ket, setKet] = useState(null);
  const miss = d ? d.missing : [];
  const open = miss.filter((m) => !m.reason).length;
  const now = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });
  const shiftTxt = miss[0] && jam ? `Shift ${miss[0].shift} ${jam.replace(':', '.')}` : jam ? `Shift jam ${jam.replace(':', '.')}` : 'Semua shift yang sudah mulai';
  return (
    <>
      <Bar title="Belum datang" backTo="#/" right={<button class="btn btn-ghost btn-sm btn-square" aria-label="Muat ulang" onClick={reload}><RefreshCw size={18} class={q && q.isFetching ? 'animate-spin' : ''} /></button>} />
      <Page>
        <ErrorBox error={err} onRetry={reload} />
        {!d ? <Spinner /> : (<>
          <div class={`mb-3 rounded-box border p-4 ${miss.length ? 'border-error/30 bg-error/5' : 'border-success/30 bg-success/5'}`}>
            <b class={`flex items-center gap-2 text-base ${miss.length ? 'text-error' : 'text-success'}`}><AlarmClock size={18} />
              {miss.length ? `${miss.length} orang belum scan masuk` : 'Semua sudah datang'}</b>
            <div class="mt-1 text-xs text-base-content/60">{shiftTxt} · sekarang {now.replace(':', '.')}{open && miss.length !== open ? ` · ${open} belum diberi keterangan` : ''}</div>
          </div>
          {miss.length > 0 && (
            <Card>
              {miss.map((m) => (
                <div class="border-b border-base-200 py-2.5 last:border-0">
                  <div class="flex items-start gap-3">
                    <Avatar name={m.name} size={36} />
                    <div class="min-w-0 flex-1">
                      <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5"><b class="text-sm">{m.name}</b>
                        {m.reason ? <span class={`badge badge-sm badge-soft h-auto whitespace-normal ${KET[m.reason][2]}`}>{KET[m.reason][0].toLowerCase()}</span>
                          : <span class={`badge badge-sm badge-soft h-auto whitespace-normal ${m.req_id ? 'badge-warning' : 'badge-error'}`}>{m.req_id ? 'pengajuan menunggu' : 'belum ada keterangan'}</span>}</div>
                      <div class="text-xs text-base-content/60">{m.bagian || '-'} · {m.shift} {m.start.replace(':', '.')} · telat {m.late} mnt</div>
                      {m.reason ? (
                        <div class="text-xs text-base-content/60">Keterangan {m.note_by} {jamTxt(m.note_at)}{m.note ? ` · "${m.note}"` : ''} · <button class="link link-primary font-semibold" onClick={() => setKet(m)}>Ubah</button></div>
                      ) : (
                        <div class="text-xs text-base-content/60">{m.req_id ? `Ada pengajuan ${(REQ_LABEL[m.req_type] || m.req_type).toLowerCase()}: menunggu persetujuan` : (m.last || 'Belum pernah absen')}</div>
                      )}
                    </div>
                  </div>
                  {!m.reason && (
                    <div class="mt-2 flex flex-wrap gap-1.5 pl-12">
                      {m.req_id && <a class="btn btn-primary btn-xs" href={`#/approval/${m.req_id}`}>Buka pengajuan</a>}
                      {Object.entries(KET).map(([k, [t, ic]]) => <button class="btn btn-outline btn-xs" onClick={() => setKet({ ...m, reason: null, _pick: k })}>{ic} {t}</button>)}
                    </div>
                  )}
                </div>
              ))}
            </Card>
          )}
          {(d.excluded.length > 0 || d.arrived > 0) && (
            <Card>
              <b class="text-sm">Tidak dihitung</b>
              <div class="text-xs leading-relaxed text-base-content/60">
                {d.excluded.map((x) => <div>{x.name} · {STATUS[x.status] || x.status}</div>)}
                {d.arrived > 0 && <div>{d.arrived} orang sudah datang</div>}
              </div>
            </Card>
          )}
          {!miss.length && !d.excluded.length && !d.arrived && <Empty>Belum ada shift yang mulai hari ini.</Empty>}
          <p class="text-xs text-base-content/60">Begitu karyawan scan di pintu, namanya hilang dari daftar ini. Keterangan langsung tampil di Laporan hari ini.</p>
          <a class="btn btn-soft btn-sm mt-2 w-full" href={`#/laporan-hari-ini${jam ? `?jam=${jam}` : ''}`}>Lihat laporan hari ini</a>
        </>)}
      </Page>
      {ket && <KetSheet m={ket._pick ? { ...ket, reason: null, note: '' } : ket} initial={ket._pick} needScan={d && d.tl_scan} onClose={() => setKet(null)} onDone={() => { setKet(null); reload(); }} />}
    </>
  );
}
