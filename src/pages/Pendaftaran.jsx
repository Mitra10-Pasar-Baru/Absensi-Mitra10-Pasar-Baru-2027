import { useEffect, useState } from 'preact/hooks';
import { RefreshCw, Check, AlertTriangle, Pencil, Link2, Search } from 'lucide-preact';
import { rpc, errMsg, supabase, select } from '../lib/supabase.js';
import { refresh } from '../lib/query.js';
import { Bar, Card, Avatar, Spinner, ErrorBox, Empty, useData, Page, Sheet, Busy, toast } from '../components/ui.jsx';
import Scanner from '../components/Scanner.jsx';
import { useApp } from '../app.jsx';

const jam = (t) => (t ? new Date(t).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }).replace(/(\d{2})[.:](\d{2})$/, '$1.$2') : '');
const oddNik = (n) => !/^(\d{5,8}|S\d{5}-\d{10}|\d{16})$/i.test(n);

function scanTxt(r) {
  if (!r.scans) return r.from_scan ? 'QR pernah di-scan di pintu' : 'Belum pernah scan di pintu (daftar tanpa QR)';
  return `QR di-scan ${r.scans}× di pintu sejak ${jam(r.first_scan)}`;
}

/** Cari karyawan aktif berdasarkan nama / NIK. */
function EmpSearch({ onPick, initial = [] }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) { setList(null); return; }
    const h = setTimeout(() => {
      const like = `%${t.replace(/[%_,()]/g, ' ')}%`;
      select(supabase.from('employees').select('id,name,nik,department,zone,card_code').eq('active', true).eq('lp_pintu', false)
        .or(`name.ilike.${like},nik.ilike.${like}`).order('name').limit(12)).then(setList).catch(() => setList([]));
    }, 300);
    return () => clearTimeout(h);
  }, [q]);
  const rows = list || initial;
  return (<>
    <label class="input input-sm w-full"><Search size={14} class="opacity-50" /><input placeholder="Cari nama / NIK karyawan…" value={q} onInput={(e) => setQ(e.currentTarget.value)} /></label>
    <div class="mt-1 max-h-56 overflow-auto">
      {rows.map((e) => (
        <button type="button" class="flex w-full items-center gap-2 border-b border-base-200 py-2 text-left text-sm" onClick={() => onPick(e)}>
          <span class="min-w-0 flex-1"><b class="block truncate">{e.name}</b><span class="text-xs text-base-content/60">NIK {e.nik} · {e.department || '-'}{e.zone ? ` · ${e.zone}` : ''}{e.card_code ? ` · kartu ${e.card_code}` : ''}</span></span>
          <Link2 size={16} class="text-primary" />
        </button>
      ))}
      {list && !list.length && <p class="p-3 text-center text-xs text-base-content/60">Tidak ditemukan.</p>}
    </div>
  </>);
}

/** Pilihan: pendaftar ternyata karyawan lama → hubungkan kode kartunya, tanpa membuat data baru. */
function LinkBox({ r, link, setLink }) {
  const [open, setOpen] = useState(false);
  if (link) return (
    <div class="mt-3 rounded-box border border-primary/40 bg-primary/5 p-3 text-sm">
      <b>Hubungkan ke karyawan lama:</b> {link.name} (NIK {link.nik}{link.department ? ` · ${link.department}` : ''})
      <div class="mt-1 text-xs text-base-content/60">Kode kartu <b>{r.nik}</b> disimpan ke data {link.name}. Tidak ada data karyawan baru; NIK & akun lama tetap.</div>
      <button class="btn btn-ghost btn-xs mt-1" onClick={() => setLink(null)}>Batal, buat karyawan baru</button>
    </div>
  );
  const sim = r.similar || [];
  return (
    <div class="mt-3 rounded-box border border-base-300 p-3 text-sm">
      <button type="button" class="flex w-full items-center justify-between text-left" onClick={() => setOpen(!open)}>
        <span><b>Ternyata karyawan lama?</b><span class="block text-xs text-base-content/60">{sim.length ? `${sim.length} nama mirip di data karyawan` : 'Kartu berisi kode lain (bukan NIK di data)'} · hubungkan kartunya, tanpa data baru</span></span>
        <Link2 size={18} class="shrink-0 text-primary" />
      </button>
      {open && <div class="mt-2"><EmpSearch initial={sim} onPick={setLink} /></div>}
    </div>
  );
}

/** HR / SM: kartu yang di-scan di pintu tapi tidak dikenal → hubungkan ke karyawan. */
function UnknownCards() {
  const [list, err, reload] = useData(['unknown-cards'], () => rpc('unknown_cards', { p_days: 7 }), { refetchInterval: 60_000 });
  const [pick, setPick] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const doLink = async (e) => {
    setBusy(true); setMsg(null);
    try { await rpc('card_link', { p_code: pick.code, p_emp: e.id }); toast(`Kartu ${pick.code} → ${e.name} · langsung bisa absen`, 'success'); setPick(null); refresh('unknown-cards', 'reg-list', 'reg-count'); }
    catch (x) { setMsg(errMsg(x)); }
    setBusy(false);
  };
  return (<>
    <ErrorBox error={err} onRetry={reload} />
    {!list ? <Spinner /> : !list.length ? <Empty>Tidak ada kartu tak dikenal 7 hari terakhir.</Empty> : (
      <Card>
        {list.map((c) => (
          <div class="flex items-center gap-3 border-b border-base-200 py-2.5 last:border-0">
            {c.photo ? <img src={c.photo} alt="" class="h-12 w-12 shrink-0 -scale-x-100 rounded-lg object-cover" /> : <div class="h-12 w-12 shrink-0 rounded-lg bg-base-200" />}
            <div class="min-w-0 flex-1">
              <b class="block truncate font-mono text-sm">{c.code}</b>
              <div class="text-xs text-base-content/60">{c.n}× scan · terakhir {jam(c.last)}</div>
              {c.reg && <div class="text-xs text-info">Sudah mendaftar: {c.reg.name} ({c.reg.status === 'pending' ? 'menunggu' : c.reg.status === 'approved' ? 'disetujui' : 'ditolak'})</div>}
              {!c.valid && <div class="text-xs text-error">Isi QR rusak · kartu perlu dicetak ulang</div>}
            </div>
            {c.valid && <button class="btn btn-primary btn-sm" onClick={() => { setPick(c); setMsg(null); }}><Link2 size={14} /> Hubungkan</button>}
          </div>
        ))}
      </Card>
    )}
    <p class="px-1 text-xs leading-relaxed text-base-content/60">Kartu yang isinya bukan NIK di data karyawan (mis. "S1…-…" atau nomor KTP). Pilih pemiliknya: kode kartu disimpan ke data karyawan itu, tablet langsung mengenalinya, dan scan pertamanya hari ini tercatat sebagai absen masuk. Lihat foto dari kamera pintu untuk memastikan orangnya.</p>
    {pick && (
      <Sheet title="Hubungkan kartu ke karyawan" onClose={() => setPick(null)}>
        <div class="mb-2 flex items-center gap-3">
          {pick.photo && <img src={pick.photo} alt="" class="h-16 w-16 -scale-x-100 rounded-xl object-cover" />}
          <div class="text-sm">Kode kartu <b class="font-mono">{pick.code}</b><div class="text-xs text-base-content/60">{pick.n}× scan · terakhir {jam(pick.last)}</div></div>
        </div>
        <EmpSearch onPick={(e) => !busy && doLink(e)} />
        {busy && <Spinner label="Menyimpan…" />}
        {msg && <div role="alert" class="alert alert-error alert-soft mt-2 text-sm">{msg}</div>}
      </Sheet>
    )}
  </>);
}

/** Detail + koreksi + setujui / tolak (cukup satu pemverifikasi). */
function Detail({ id, onClose }) {
  const { profile } = useApp();
  const free = profile.role === 'hr' || profile.role === 'store_manager';
  const [r, err, reload] = useData(['reg', id], () => rpc('reg_get', { p_id: id }));
  const [opt] = useData(['reg-options'], () => rpc('reg_options'), { staleTime: 300_000 });
  const [edit, setEdit] = useState(false);
  const [fix, setFix] = useState({});
  const [step, setStep] = useState(null); // null | 'scan-ok' | 'scan-no' | 'tolak'
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { if (r) setFix({ name: r.name, department: r.department, role: r.role, zone: r.zone || '', brand: r.brand || '', supervisor_id: r.supervisor_id }); }, [r && r.id]);

  const [link, setLink] = useState(null);
  const decide = async (ok, card) => {
    setBusy(true); setMsg(null);
    try {
      if (ok && link) {
        await rpc('reg_decide', { p_id: id, p_ok: true, p_card: card || null, p_fix: { link_emp: link.id }, p_reason: null });
        toast(`Kartu dihubungkan ke ${link.name} · langsung bisa absen`, 'success'); refresh('reg-list', 'reg-count'); onClose(); setBusy(false); return;
      }
      const changed = edit ? Object.fromEntries(Object.entries(fix).filter(([k, v]) => (v || null) !== (r[k] || null))) : {};
      await rpc('reg_decide', { p_id: id, p_ok: ok, p_card: card || null, p_fix: Object.keys(changed).length ? changed : null, p_reason: ok ? null : reason || null });
      toast(ok ? `${fix.name || r.name} disetujui · ID card langsung bisa absen` : `Pendaftaran ${r.name} ditolak`, 'success');
      refresh('reg-list', 'reg-count'); onClose();
    } catch (e) {
      const m = errMsg(e);
      setMsg(m); setStep(null);
      if (/Sudah diproses/.test(m)) { refresh('reg-list', 'reg-count'); reload(); }
    }
    setBusy(false);
  };
  const go = (ok) => (free ? decide(ok) : setStep(ok ? 'scan-ok' : 'scan-no'));

  if (err) return <Sheet title="Pendaftaran" onClose={onClose}><ErrorBox error={err} onRetry={reload} /></Sheet>;
  if (!r) return <Sheet title="Pendaftaran" onClose={onClose}><Spinner /></Sheet>;
  const done = r.status !== 'pending';
  const sales = fix.department === 'Sales';
  const sup = opt && opt.supervisors.find((s) => s.id === fix.supervisor_id);
  const rows = [['NIK', r.nik], ['Nama karyawan', r.name], ['Bagian', r.department], ['Jabatan', r.role_label], ['Zona', r.zone || '–'], ['Brand', r.brand || '–'], ['Kategori', r.category || '–'], ['Atasan langsung', r.supervisor || '–'], ['Kuota cuti', '12 hari (standar, bisa diubah HR)']];

  return (
    <Sheet title={done ? 'Pendaftaran' : 'Verifikasi pendaftaran'} onClose={onClose}>
      {step && step.startsWith('scan') ? (<>
        <div class="mb-2 text-sm">{step === 'scan-ok' ? (link ? `Hubungkan kartu ke ${link.name}` : 'Setujui') : 'Tolak'} <b>{link ? '' : r.name}</b> · scan ID card Anda</div>
        <Scanner camera="user" onScan={(t) => !busy && decide(step === 'scan-ok', t)} paused={busy} hint="Arahkan ke QR di ID card Anda" height={300} />
        {msg && <div role="alert" class="alert alert-error alert-soft mt-3 text-sm">{msg}</div>}
        <button class="btn btn-ghost mt-2 w-full" disabled={busy} onClick={() => { setStep(null); setMsg(null); }}>Kembali</button>
      </>) : (<>
        <div class="flex items-center gap-3 rounded-box border border-base-300 p-3">
          {r.photo ? <img src={r.photo} alt="" class="h-16 w-16 shrink-0 -scale-x-100 rounded-xl object-cover" /> : <Avatar name={r.name} size={56} />}
          <div class="min-w-0 flex-1">
            <b class="block truncate">{r.name}</b>
            <div class={`text-xs ${r.scans ? 'text-success' : 'text-base-content/60'}`}>{r.scans ? '✓ ' : ''}{scanTxt(r)}</div>
            {r.photo && <div class="text-[11px] text-base-content/50">Foto dari kamera pintu LP</div>}
            {oddNik(r.nik) && <div class="text-xs text-warning"><AlertTriangle size={12} class="-mt-0.5 inline" /> Format NIK beda dari biasanya · cek ID card</div>}
          </div>
        </div>
        {done && (
          <div class={`mt-3 rounded-box p-3 text-sm ${r.status === 'approved' ? 'bg-success/10' : 'bg-error/10'}`}>
            <b>{r.status === 'approved' ? 'Disetujui' : 'Ditolak'}</b> oleh {r.decided_by_name} · {jam(r.decided_at)}{r.reason ? ` · ${r.reason}` : ''}
          </div>
        )}
        {!edit ? (
          <div class="mt-3 rounded-box border border-base-300 px-3 py-1.5">
            <div class="flex items-center justify-between py-1"><b class="text-sm text-primary">{done ? 'Data karyawan' : link ? 'Data dari pendaftar (tidak dibuat)' : 'Data karyawan yang akan dibuat'}</b>
              {!done && !link && <button class="btn btn-ghost btn-xs text-primary" onClick={() => setEdit(true)}><Pencil size={13} /> Koreksi</button>}</div>
            {rows.map(([k, v]) => <div class="flex justify-between gap-3 border-t border-base-200 py-1.5 text-[13px]"><span class="text-base-content/60">{k}</span><b class="text-right">{v}</b></div>)}
          </div>
        ) : (
          <div class="mt-3 flex flex-col gap-2 rounded-box border border-primary/40 p-3 text-sm">
            <b class="text-primary">Koreksi data (NIK tidak bisa diubah)</b>
            <label class="text-xs font-semibold">Nama karyawan<input class="input input-sm mt-1 w-full" maxLength={80} value={fix.name} onInput={(e) => setFix({ ...fix, name: e.currentTarget.value })} /></label>
            {opt && (<>
              <label class="text-xs font-semibold">Bagian
                <select class="select select-sm mt-1 w-full" value={fix.department} onChange={(e) => setFix({ ...fix, department: e.currentTarget.value })}>{opt.departments.map((d) => <option>{d}</option>)}</select></label>
              <label class="text-xs font-semibold">Jabatan
                <select class="select select-sm mt-1 w-full" value={fix.role} onChange={(e) => setFix({ ...fix, role: e.currentTarget.value })}><option value="staff">Staff</option><option value="team_leader">Team Leader</option></select></label>
              {sales && !opt.auto.Sales[fix.role].brand ? (<>
                <label class="text-xs font-semibold">Zona
                  <select class="select select-sm mt-1 w-full" value={fix.zone} onChange={(e) => setFix({ ...fix, zone: e.currentTarget.value })}><option value="">Pilih zona</option>{opt.zones.map((z) => <option>{z}</option>)}</select></label>
                <label class="text-xs font-semibold">Brand
                  <input class="input input-sm mt-1 w-full" list="reg-brands" maxLength={60} value={fix.brand} onInput={(e) => setFix({ ...fix, brand: e.currentTarget.value })} /></label>
                <datalist id="reg-brands">{opt.brands.map((b) => <option value={b.brand} />)}</datalist>
              </>) : sales ? (
                <label class="text-xs font-semibold">Zona (brand otomatis: {opt.auto.Sales[fix.role].brand})
                  <select class="select select-sm mt-1 w-full" value={fix.zone} onChange={(e) => setFix({ ...fix, zone: e.currentTarget.value })}><option value="">Pilih zona</option>{opt.zones.map((z) => <option>{z}</option>)}</select></label>
              ) : <div class="text-xs text-base-content/60">Zona, brand & kategori otomatis mengikuti bagian {fix.department}: {opt.auto[fix.department][fix.role].zone || '–'} · {opt.auto[fix.department][fix.role].brand || '–'} · {opt.auto[fix.department][fix.role].category || '–'}</div>}
              <label class="text-xs font-semibold">Atasan langsung
                <select class="select select-sm mt-1 w-full" value={fix.supervisor_id} onChange={(e) => setFix({ ...fix, supervisor_id: e.currentTarget.value })}>
                  {opt.supervisors.map((s) => <option value={s.id}>{s.name} · {s.role === 'team_leader' ? `TL ${s.department || ''}` : s.role === 'manager' ? 'Manager' : 'Store Manager'}</option>)}
                </select></label>
              {sup && sup.id !== r.supervisor_id && <div class="text-xs text-warning">Atasan diganti ke {sup.name}.</div>}
            </>)}
            <button class="btn btn-ghost btn-xs self-start" onClick={() => { setEdit(false); setFix({ name: r.name, department: r.department, role: r.role, zone: r.zone || '', brand: r.brand || '', supervisor_id: r.supervisor_id }); }}>Batalkan koreksi</button>
          </div>
        )}
        {!done && <LinkBox r={r} link={link} setLink={setLink} />}
        {msg && <div role="alert" class="alert alert-error alert-soft mt-3 text-sm">{msg}</div>}
        {!done && (step === 'tolak' ? (
          <div class="mt-3 flex flex-col gap-2">
            <label class="text-xs font-semibold">Alasan ditolak (dilihat pendaftar)
              <input class="input mt-1 w-full" maxLength={120} placeholder="mis. bukan karyawan toko ini" value={reason} onInput={(e) => setReason(e.currentTarget.value)} /></label>
            <div class="flex gap-2"><button class="btn btn-ghost flex-1" onClick={() => setStep(null)}>Batal</button>
              <button class="btn btn-error flex-[2]" disabled={busy} onClick={() => go(false)}><Busy busy={busy}>{free ? 'Tolak' : 'Tolak · scan ID card'}</Busy></button></div>
          </div>
        ) : (
          <div class="mt-3 flex gap-2">
            <button class="btn btn-outline btn-error flex-1" disabled={busy} onClick={() => setStep('tolak')}>Tolak</button>
            <button class="btn btn-success flex-[2]" disabled={busy} onClick={() => go(true)}><Busy busy={busy}><Check size={16} /> {link ? (free ? 'Hubungkan kartu' : 'Hubungkan · scan ID card') : free ? 'Setujui & aktifkan' : 'Setujui · scan ID card'}</Busy></button>
          </div>
        ))}
        {!done && <p class="mt-2 text-xs leading-relaxed text-base-content/60">Cukup satu pemverifikasi (atasan / Manager / HR / Store Manager). Setelah disetujui: data karyawan dibuat, ID card & QR langsung bisa absen, scan pertama hari ini ikut masuk absensi. Jadwal shift tetap diatur TL.</p>}
      </>)}
    </Sheet>
  );
}

export default function Pendaftaran({ query = {} }) {
  const { profile } = useApp();
  const free = profile.role === 'hr' || profile.role === 'store_manager';
  const [tab, setTab] = useState(query.tab || 'pending');
  const [open, setOpen] = useState(query.id || null);
  const lt = tab === 'kartu' ? 'pending' : tab;
  const [list, err, reload, , q] = useData(['reg-list', lt], () => rpc('reg_list', { p_status: lt }), { refetchInterval: 30_000 });
  const ot = lt === 'pending' ? 'selesai' : 'pending';
  const [other] = useData(['reg-list', ot], () => rpc('reg_list', { p_status: ot }));
  useEffect(() => { if (query.id) setOpen(query.id); }, [query.id]);
  const n = (t) => (t === lt ? list : other);
  return (
    <>
      <Bar title="Pendaftaran karyawan" backTo="#/menu" right={<button class="btn btn-ghost btn-sm btn-square" aria-label="Muat ulang" onClick={reload}><RefreshCw size={18} class={q && q.isFetching ? 'animate-spin' : ''} /></button>} />
      <Page>
        <div class="mb-3 flex gap-1.5">
          {[['pending', 'Menunggu'], ['selesai', 'Selesai']].map(([k, l]) => (
            <button class={`btn btn-sm ${tab === k ? 'btn-primary' : 'btn-outline'}`} onClick={() => setTab(k)}>{l}{n(k) ? ` ${n(k).length}` : ''}</button>
          ))}
          {free && <button class={`btn btn-sm ${tab === 'kartu' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setTab('kartu')}>Kartu tak dikenal</button>}
        </div>
        {tab === 'kartu' ? <UnknownCards /> : (<>
        <ErrorBox error={err} onRetry={reload} />
        {!list ? <Spinner /> : !list.length ? <Empty>{tab === 'pending' ? 'Tidak ada pendaftaran yang menunggu.' : 'Belum ada pendaftaran 30 hari terakhir.'}</Empty> : (
          <Card>
            {list.map((r) => (
              <button class="flex w-full items-start gap-3 border-b border-base-200 py-2.5 text-left last:border-0" onClick={() => setOpen(r.id)}>
                <Avatar name={r.name} size={36} />
                <div class="min-w-0 flex-1">
                  <b class="block truncate text-sm">{r.name}</b>
                  <div class="text-xs text-base-content/60">NIK {r.nik} · {r.department} · {r.role_label}{r.supervisor ? ` · atasan ${r.supervisor}` : ''}</div>
                  {r.status === 'pending' ? (<>
                    <div class={`text-xs ${r.scans ? 'text-success' : 'text-base-content/60'}`}>{r.scans ? '✓ ' : ''}{scanTxt(r)}</div>
                    {oddNik(r.nik) && <div class="text-xs text-warning"><AlertTriangle size={12} class="-mt-0.5 inline" /> Format NIK beda dari biasanya</div>}
                  </>) : <div class={`text-xs ${r.status === 'approved' ? 'text-success' : 'text-error'}`}>{r.status === 'approved' ? 'Disetujui' : 'Ditolak'} {r.decided_by_name} · {jam(r.decided_at)}</div>}
                </div>
                <span class="text-xs text-base-content/50">{jam(r.created_at)}</span>
              </button>
            ))}
          </Card>
        )}
        </>)}
        {tab !== 'kartu' && <p class="px-1 text-xs leading-relaxed text-base-content/60">Pendaftar memilih atasannya sendiri. Yang bisa memverifikasi: atasan tersebut, atasan di atasnya, HR, dan Store Manager. Begitu satu orang memproses, permintaan hilang dari yang lain.</p>}
      </Page>
      {open && <Detail id={open} onClose={() => { setOpen(null); if (query.id) history.replaceState(null, '', '#/pendaftaran'); }} />}
    </>
  );
}
