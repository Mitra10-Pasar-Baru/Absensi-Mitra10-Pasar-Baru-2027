import { useEffect, useState } from 'preact/hooks';
import { Coffee, AlarmClock, Home as HomeIcon, Check, CalendarDays } from 'lucide-preact';
import { rpc, errMsg } from '../lib/supabase.js';
import { refresh } from '../lib/query.js';
import { fmtTime, fmtDate } from '../lib/fmt.js';
import { Card, useData, Sheet, Busy, toast } from '../components/ui.jsx';
import Scanner from '../components/Scanner.jsx';

const MIN = 60_000;
function useNow(ms = 30_000) {
  const [n, setN] = useState(Date.now());
  useEffect(() => { const h = setInterval(() => setN(Date.now()), ms); return () => clearInterval(h); }, [ms]);
  return n;
}
const Pill = ({ kind = '', children }) => <span class={`badge badge-sm h-auto whitespace-nowrap py-0.5 font-semibold ${kind}`}>{children}</span>;
const KV = ({ k, v, cls = '' }) => <div class="flex justify-between gap-3 text-[13px]"><span class="text-base-content/60">{k}</span><b class={`text-right ${cls}`}>{v}</b></div>;

/** Kartu istirahat: mulai, durasi, jam seharusnya kembali. */
export function BreakCard({ b }) {
  const now = useNow();
  if (!b) return null;
  if (!b.out_at) return (
    <Card><div class="flex items-center gap-2"><Coffee size={16} class="text-base-content/60" /><b class="text-sm">Istirahat</b></div>
      <p class="text-[12.5px] text-base-content/60">Belum istirahat · jatah {b.minutes} menit. Scan "Istirahat" di tablet pintu saat mulai.</p></Card>
  );
  const out = Date.parse(b.out_at), due = Date.parse(b.due);
  if (b.back_at) {
    const used = Math.round((Date.parse(b.back_at) - out) / MIN);
    return (
      <Card><div class="flex items-center gap-2"><Coffee size={16} class="text-base-content/60" /><b class="flex-1 text-sm">Istirahat hari ini</b>
        <Pill kind={used > b.minutes ? 'badge-error badge-soft' : 'badge-success badge-soft'}>{used > b.minutes ? 'Lewat batas' : 'Selesai'}</Pill></div>
        <KV k={`${fmtTime(b.out_at)} – ${fmtTime(b.back_at)}`} v={`${used} dari ${b.minutes} menit`} cls={used > b.minutes ? 'text-error' : 'text-success'} /></Card>
    );
  }
  const left = Math.ceil((due - now) / MIN);
  if (left < 0) return (
    <div class="mb-3 rounded-box border-[1.5px] border-error bg-error/10 p-3.5">
      <div class="flex items-center gap-2"><AlarmClock size={18} class="text-error" /><b class="flex-1 text-sm text-error">Istirahat lewat waktu</b><b class="text-xl text-error">+{-left} mnt</b></div>
      <div class="mt-1.5 space-y-1"><KV k="Mulai · durasi" v={`${fmtTime(b.out_at)} · ${b.minutes} menit`} /><KV k="Seharusnya kembali" v={fmtTime(b.due)} cls="text-error" /></div>
      <p class="mt-1.5 text-[11.5px] text-error">Segera kembali dan scan "Istirahat" di tablet pintu.</p>
    </div>
  );
  const pct = Math.min(100, Math.max(0, ((now - out) / (due - out)) * 100));
  return (
    <div class="mb-3 rounded-box border-[1.5px] border-warning bg-warning/10 p-3.5">
      <div class="flex items-center gap-2"><Coffee size={18} class="text-warning" /><b class="flex-1 text-sm">Sedang istirahat</b><b class="text-xl tabular-nums text-warning">{left} mnt</b></div>
      <div class="mt-2 h-2 overflow-hidden rounded bg-base-300"><div class="h-full bg-warning" style={{ width: `${pct}%` }} /></div>
      <div class="mt-2 grid grid-cols-3 text-center text-[11px] text-base-content/60">
        <div>Mulai<b class="block text-[15px] text-base-content">{fmtTime(b.out_at)}</b></div>
        <div>Durasi<b class="block text-[15px] text-base-content">{b.minutes} menit</b></div>
        <div>Kembali<b class="block text-[15px] text-warning">{fmtTime(b.due)}</b></div>
      </div>
      <p class="mt-1.5 text-[11.5px] text-base-content/70">Scan "Istirahat" lagi di tablet pintu saat kembali.</p>
    </div>
  );
}

/** Kartu jam pulang staff: minta izin → menunggu → disetujui / ditolak. */
export function PulangCard({ p, onChange }) {
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  if (!p) return null;
  const jam = fmtTime(p.planned_out);
  const ask = async () => {
    setBusy(true); setMsg(null);
    try { await rpc('pulang_request'); toast('Izin pulang terkirim ke atasan', 'success'); onChange(); } catch (e) { setMsg(errMsg(e)); }
    setBusy(false);
  };
  const head = (badge) => <div class="flex items-center gap-2"><HomeIcon size={16} class="text-base-content/60" /><b class="flex-1 text-sm">Jam pulang · {jam}</b>{badge}</div>;
  if (p.checked_out && p.status !== 'approved') return (
    <Card>{head(<Pill kind="badge-warning badge-soft">Tanpa approval</Pill>)}
      <p class="text-[12.5px] text-base-content/60">Scan pulang {fmtTime(p.checked_out)} sebelum izin pulang disetujui. Tercatat "pulang tanpa approval"{p.status === 'pending' ? '; atasan masih bisa menyetujui.' : '.'}</p></Card>
  );
  if (p.status === 'approved') return (
    <Card>{head(<Pill kind="badge-success badge-soft"><Check size={12} class="-mt-0.5 inline" /> Disetujui</Pill>)}
      <KV k="Disetujui" v={`${p.decided_by} · ${fmtTime(p.decided_at)}`} cls="text-success" />
      {!p.checked_out && <p class="text-[11.5px] text-base-content/60">Silakan scan pulang di tablet pintu mulai {jam}.</p>}</Card>
  );
  if (p.status === 'pending') return (
    <Card>{head(<Pill kind="badge-warning badge-soft">Menunggu approval</Pill>)}
      <KV k="Diminta" v={fmtTime(p.requested_at)} /><KV k="Menunggu" v={p.waiting || (p.supervisor ? `${p.supervisor} (atasan)` : 'Atasan')} />
      <p class="text-[11.5px] text-base-content/60">{p.stage === 2 ? 'Sudah diteruskan ke Manager yang bertugas.' : `Sudah dapat notifikasi. Bila belum diproses ${p.escalate_min || 15} menit, otomatis diteruskan ke Manager yang bertugas.`}</p></Card>
  );
  const open = now >= Date.parse(p.from);
  return (
    <Card>{head(p.status === 'rejected' ? <Pill kind="badge-error badge-soft">Ditolak</Pill> : <Pill kind={open ? 'badge-warning badge-soft' : ''}>Belum diminta</Pill>)}
      {p.status === 'rejected' && (<><KV k="Ditolak" v={`${p.decided_by} · ${fmtTime(p.decided_at)}`} cls="text-error" />{p.note && <KV k="Catatan" v={p.note} />}</>)}
      {!p.checked_in ? <p class="text-[12.5px] text-base-content/60">Absen masuk dulu di tablet pintu.</p>
        : open ? (<>
          {p.status !== 'rejected' && <p class="text-[12.5px] text-base-content/60">Jadwal pulang Anda wajib disetujui atasan sebelum scan pulang.</p>}
          <button class={`btn ${p.status === 'rejected' ? 'btn-outline btn-primary btn-sm' : 'btn-primary'} mt-1`} disabled={busy} onClick={ask}><Busy busy={busy}>{p.status === 'rejected' ? 'Minta lagi' : `Minta izin pulang ${jam}`}</Busy></button>
        </>) : <p class="text-[12.5px] text-base-content/60">Izin pulang bisa diminta mulai <b>{fmtTime(p.from)}</b> ({Math.round((Date.parse(p.planned_out) - Date.parse(p.from)) / MIN)} menit sebelum jadwal pulang). Wajib disetujui atasan{p.supervisor ? <>: <b>{p.supervisor}</b></> : ''} (bila off, TL bagian yang sama yang bertugas).</p>}
      {msg && <p class="text-xs text-error">{msg}</p>}
    </Card>
  );
}

export function BesokCard({ b }) {
  if (!b) return null;
  const d = new Date(b.date + 'T12:00:00+07:00');
  const txt = !b.code ? 'Belum ada jadwal' : b.is_work ? `${b.name} ${fmtTime(b.start)}–${fmtTime(b.end)}` : b.name;
  return (
    <Card>
      <div class="flex items-center"><b class="flex-1 text-sm">Jadwal besok</b><a class="text-xs font-bold text-primary" href="#/jadwal">Lihat jadwal ›</a></div>
      <div class="flex items-center gap-3">
        <div class="w-11 rounded-lg bg-primary/10 py-1 text-center"><div class="text-[10px] font-bold uppercase text-primary">{d.toLocaleDateString('id-ID', { weekday: 'short', timeZone: 'Asia/Jakarta' })}</div><b class="text-lg">{d.getUTCDate()}</b></div>
        <div><b class="text-[14.5px]">{txt}</b><div class="text-xs text-base-content/60">{fmtDate(b.date, { weekday: 'long', day: 'numeric', month: 'short' })}{b.code && !b.is_work ? ' · selamat beristirahat' : ''}</div></div>
      </div>
    </Card>
  );
}

/** Atasan: staff yang minta izin pulang, setujui sekaligus dengan satu scan ID card. */
export function PulangApprove({ free }) {
  const [list, , reload] = useData(['pulang-pending'], () => rpc('pulang_pending'), { refetchInterval: 30_000 });
  const [sel, setSel] = useState(null);
  const [step, setStep] = useState(null); // 'ok' | 'no'
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  if (!list || !list.length) return null;
  const nTanpa = list.filter((x) => x.tanpa).length;
  const nMinta = list.length - nTanpa;
  const chosen = sel || list.map((x) => x.id);
  const toggle = (id) => setSel(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  const decide = async (ok, card) => {
    setBusy(true); setMsg(null);
    try {
      const r = await rpc('pulang_decide', { p_ids: chosen, p_ok: ok, p_card: card || null, p_note: ok ? null : note || null });
      toast(`${r.done} izin pulang ${ok ? 'disetujui' : 'ditolak'}${r.skipped ? ` · ${r.skipped} sudah diproses orang lain` : ''}`, 'success');
      setStep(null); setSel(null); setNote(''); refresh('pulang-pending', 'pending'); reload();
    } catch (e) { setMsg(errMsg(e)); }
    setBusy(false);
  };
  const go = (ok) => (free ? decide(ok) : setStep(ok ? 'ok' : 'no'));
  return (
    <div id="pulang" class="mb-3 rounded-box border-[1.5px] border-warning bg-warning/10 p-3.5">
      <b class="text-sm">🏠 {nMinta ? `${nMinta} staff minta izin pulang` : ''}{nMinta && nTanpa ? ' · ' : ''}{nTanpa ? `${nTanpa} pulang tanpa approval` : ''}</b>
      {nTanpa > 0 && <p class="text-[11.5px] text-base-content/60">Sudah scan pulang tanpa minta izin. Setujui atau tolak; tanda "tanpa approval" tetap tercatat di laporan.</p>}
      {list.map((x) => (
        <label class="flex cursor-pointer items-center gap-3 border-b border-base-content/10 py-2 last:border-0">
          <input type="checkbox" class="checkbox checkbox-primary checkbox-sm" checked={chosen.includes(x.id)} onChange={() => toggle(x.id)} />
          <span class="min-w-0 flex-1"><b class="block truncate text-[13.5px]">{x.name}</b>
            <span class="text-[11.5px] text-base-content/60">{x.bagian} · {x.shift || ''} s/d {fmtTime(x.planned_out)}{x.requested_at ? ` · diminta ${fmtTime(x.requested_at)}` : ''}</span>
            {x.tanpa ? <span class="block text-[11.5px] font-semibold text-error">Pulang tanpa approval · scan pulang {fmtTime(x.out_at)}</span>
              : x.out_unapproved && <span class="block text-[11.5px] text-warning">Sudah scan pulang {fmtTime(x.out_at)}</span>}</span>
        </label>
      ))}
      {step === 'no' && !free ? null : step === 'tolak' && (
        <input class="input input-sm mt-2 w-full" maxLength={120} placeholder="Catatan untuk staff (opsional)" value={note} onInput={(e) => setNote(e.currentTarget.value)} />
      )}
      {msg && <p class="mt-1 text-xs text-error">{msg}</p>}
      <div class="mt-2 flex gap-2">
        {step === 'tolak'
          ? <><button class="btn btn-ghost btn-sm flex-1" onClick={() => setStep(null)}>Batal</button><button class="btn btn-error btn-sm flex-[2]" disabled={!chosen.length || busy} onClick={() => go(false)}><Busy busy={busy}>Tolak {chosen.length}{free ? '' : ' · scan ID card'}</Busy></button></>
          : <><button class="btn btn-ghost btn-sm flex-1" disabled={!chosen.length} onClick={() => setStep('tolak')}>Tolak…</button><button class="btn btn-success btn-sm flex-[2]" disabled={!chosen.length || busy} onClick={() => go(true)}><Busy busy={busy}><Check size={14} /> Setujui {chosen.length}{free ? '' : ' · scan ID card'}</Busy></button></>}
      </div>
      {(step === 'ok' || step === 'no') && (
        <Sheet title={step === 'ok' ? `Setujui ${chosen.length} izin pulang` : `Tolak ${chosen.length} izin pulang`} onClose={() => setStep(step === 'no' ? 'tolak' : null)}>
          <Scanner camera="user" onScan={(t) => !busy && decide(step === 'ok', t)} paused={busy} hint="Arahkan ke QR di ID card Anda" height={300} />
          {msg && <div role="alert" class="alert alert-error alert-soft mt-3 text-sm">{msg}</div>}
        </Sheet>
      )}
    </div>
  );
}

export function useMyDay(id) {
  return useData(['my-day', id], () => rpc('my_day'), { refetchInterval: 60_000 });
}
export { CalendarDays };
