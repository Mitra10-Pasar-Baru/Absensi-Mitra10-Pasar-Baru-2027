import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Check, ChevronDown, Search, Plus, Download, QrCode } from 'lucide-preact';
import QRCode from 'qrcode';
import { rpc } from '../lib/supabase.js';
import { useData, Spinner, ErrorBox, Sheet, Busy } from '../components/ui.jsx';

// Halaman publik (tanpa login): karyawan yang QR-nya belum dikenal / belum punya QR mendaftar sendiri.
const KEY = 'absensi-daftar';
const ROLES = [['staff', 'Staff'], ['team_leader', 'Team Leader']];
const NIK_RE = /^[A-Za-z0-9._-]{3,30}$/;
const saved = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const remember = (t, nik, name) => { try { localStorage.setItem(KEY, JSON.stringify([{ t, nik, name }, ...saved().filter((x) => x.nik !== nik)].slice(0, 5))); } catch { /* abaikan */ } };
const jam = (t) => new Date(t).toLocaleString('id-ID', { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }).replace(/\./g, ':').replace(/(\d{2}):(\d{2})$/, '$1.$2');

function Head({ sub = 'Daftar data karyawan' }) {
  return (<>
    <div class="bg-primary px-4 pb-3.5 pt-3 text-primary-content">
      <div class="mx-auto flex max-w-xl items-center gap-2.5">
        <span class="rounded-lg bg-white px-2 py-1 text-[13px] font-black text-primary">MITRA<span class="text-[#e2231a]">10</span></span>
        <div><b class="block text-[15px]">{sub}</b><span class="text-[11px] opacity-85">Mitra10 Pasar Baru · Absensi</span></div>
      </div>
    </div>
    <div class="h-1 bg-[linear-gradient(90deg,#e2231a_0_33%,#ffc400_33%_66%,#fff_66%)]" />
  </>);
}
const Sec = ({ title, children }) => <div class="flex flex-col gap-3.5 rounded-2xl border border-base-300 bg-base-100 p-3.5"><b class="text-sm text-primary">{title}</b>{children}</div>;
const Lbl = ({ t, hint }) => <div class="mb-1.5"><div class="text-[13px] font-bold">{t}</div>{hint && <div class="text-[11.5px] text-base-content/60">{hint}</div>}</div>;
function Chips({ items, value, onPick }) {
  return (
    <div class="flex flex-wrap gap-2">
      {items.map(([k, l]) => (
        <button type="button" class={`rounded-full border-[1.5px] px-3.5 py-2 text-[13.5px] font-semibold ${value === k ? 'border-primary bg-primary text-primary-content' : 'border-base-300 bg-base-100'}`}
          aria-pressed={value === k} onClick={() => onPick(k)}>{value === k && <Check size={14} class="-mt-0.5 mr-1 inline" />}{l}</button>
      ))}
    </div>
  );
}
const Auto = ({ v, why }) => (<>
  <div class="flex items-center gap-2 rounded-xl border-[1.5px] border-base-300 bg-base-200/60 px-3 py-3 text-[15px]"><span class="flex-1">{v || '–'}</span><span class="rounded-md bg-base-300/60 px-1.5 py-0.5 text-[11px] font-bold text-base-content/60">otomatis</span></div>
  <div class="mt-1 text-[11.5px] text-base-content/60">{why}</div>
</>);
const Pick = ({ v, ph, onClick }) => (
  <button type="button" class={`flex w-full items-center gap-2 rounded-xl border-[1.5px] bg-base-100 px-3 py-3 text-left text-[15px] ${v ? 'border-primary' : 'border-base-300 text-base-content/50'}`} onClick={onClick}>
    <span class="flex-1 truncate">{v || ph}</span><ChevronDown size={18} class="text-base-content/50" />
  </button>
);

function SupSheet({ opt, dept, role, value, onPick, onClose }) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const list = opt.supervisors.filter((s) => (q ? s.name.toLowerCase().includes(q.toLowerCase()) : true));
  const mine = role === 'team_leader'
    ? list.filter((s) => s.role === 'manager' || s.role === 'store_manager')
    : list.filter((s) => s.role === 'team_leader' && s.department === dept);
  const shown = all || q || !mine.length ? list : mine;
  const lbl = (s) => s.role === 'team_leader' ? `TL ${s.department || ''}${s.zone && s.department === 'Sales' ? ` · ${s.zone}` : ''}` : s.role === 'manager' ? 'Manager' : 'Store Manager';
  return (
    <Sheet title="Pilih atasan langsung" onClose={onClose}>
      <label class="input w-full"><Search size={16} class="opacity-50" /><input placeholder="Cari nama…" value={q} onInput={(e) => setQ(e.currentTarget.value)} /></label>
      {!all && !q && mine.length > 0 && <div class="mt-3 text-xs font-bold text-base-content/60">{role === 'team_leader' ? 'Manager & Store Manager' : `TL bagian ${dept}`}</div>}
      <div class="mt-1 max-h-[46vh] overflow-auto">
        {shown.map((s) => (
          <button type="button" class="flex w-full items-center gap-3 border-b border-base-200 px-1 py-2.5 text-left" onClick={() => onPick(s)}>
            <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-extrabold text-primary">{s.name.split(' ').slice(0, 2).map((w) => w[0]).join('')}</span>
            <span class="min-w-0 flex-1"><b class="block truncate text-sm">{s.name}</b><span class="text-xs text-base-content/60">{lbl(s)}</span></span>
            {value === s.id && <Check size={18} class="text-primary" />}
          </button>
        ))}
        {!shown.length && <p class="p-4 text-center text-sm text-base-content/60">Nama tidak ditemukan.</p>}
      </div>
      {!all && !q && mine.length > 0 && <button type="button" class="link link-primary mt-2 text-sm font-semibold" onClick={() => setAll(true)}>Tidak ada di daftar? Tampilkan semua atasan</button>}
    </Sheet>
  );
}

function BrandSheet({ opt, value, onPick, onClose }) {
  const [q, setQ] = useState(value || '');
  const t = q.trim().replace(/\s+/g, ' ');
  const list = opt.brands.filter((b) => b.brand.toLowerCase().includes(t.toLowerCase()));
  const exact = opt.brands.some((b) => b.brand.toLowerCase() === t.toLowerCase());
  return (
    <Sheet title="Pilih brand" onClose={onClose}>
      <label class="input w-full"><Search size={16} class="opacity-50" /><input autoFocus placeholder="Ketik nama brand…" maxLength={60} value={q} onInput={(e) => setQ(e.currentTarget.value)} /></label>
      <div class="mt-3 text-xs font-bold text-base-content/60">Brand yang sudah ada di data karyawan</div>
      <div class="mt-1 max-h-[42vh] overflow-auto">
        {list.map((b) => (
          <button type="button" class="flex w-full items-center border-b border-base-200 px-1 py-3 text-left" onClick={() => onPick(b.brand)}>
            <b class="flex-1 text-[14.5px]">{b.brand}</b><span class="mr-2 text-xs text-base-content/60">{b.n} orang</span>{value === b.brand && <Check size={18} class="text-primary" />}
          </button>
        ))}
        {!list.length && <p class="p-3 text-center text-sm text-base-content/60">Belum ada brand "{t}".</p>}
      </div>
      {t && !exact && (
        <button type="button" class="mt-3 flex w-full items-center gap-2 rounded-xl border-[1.5px] border-dashed border-primary/40 p-3 text-left text-sm font-bold text-primary" onClick={() => onPick(t)}>
          <Plus size={16} /> Tidak ada? Tambah brand baru "{t}"
        </button>
      )}
      <p class="mt-2 text-[11.5px] leading-relaxed text-base-content/60">Memilih dari daftar menjaga penulisan brand tetap seragam. Brand baru diperiksa saat verifikasi.</p>
    </Sheet>
  );
}

export default function Daftar({ query = {} }) {
  const fromDoor = !!query.nik;
  const [f, setF] = useState({ nik: (query.nik || '').trim(), name: '', department: '', role: '', zone: '', brand: '', sup: null });
  const [chk, setChk] = useState(null); // hasil periksa NIK: { state, nik }
  const [opt, setOpt] = useState(null); // pilihan form, hanya setelah NIK baru diperiksa
  const [checking, setChecking] = useState(false);
  const [sheet, setSheet] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const prev = useMemo(saved, []);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  // Langkah 1: NIK diperiksa dulu. Form & daftar atasan baru dibuka bila NIK belum ada di sistem.
  const check = async (nikIn) => {
    const nik = (nikIn != null ? nikIn : f.nik).trim();
    setMsg(null);
    if (!NIK_RE.test(nik)) { setChk({ state: 'tidak_valid', nik }); return; }
    setChecking(true);
    try {
      const r = await rpc('reg_check', { p_nik: nik });
      if (r.state === 'baru') setOpt(await rpc('reg_options_for', { p_nik: nik }));
      setChk({ ...r, nik });
    } catch (e) { setMsg(e.message); }
    setChecking(false);
  };
  useEffect(() => { if (fromDoor) check(f.nik); }, []);
  const ubahNik = () => { setChk(null); setOpt(null); setMsg(null); };

  if (!chk || chk.state !== 'baru' || !opt) {
    const mineChk = chk && prev.find((x) => x.nik.toUpperCase() === chk.nik.toUpperCase());
    return (
      <div class="min-h-screen bg-base-200/50">
        <Head />
        <form class="mx-auto flex max-w-xl flex-col gap-3 p-4" onSubmit={(e) => { e.preventDefault(); check(); }}>
          {prev[0] && !fromDoor && (
            <a class="rounded-xl bg-primary/10 px-3.5 py-3 text-[13px] leading-relaxed" href={`#/daftar/status?t=${prev[0].t}`}>
              Anda sudah mengirim pendaftaran <b>{prev[0].name}</b>. <span class="font-bold text-primary">Lihat status →</span>
            </a>
          )}
          <div class="rounded-xl bg-primary/10 px-3.5 py-3 text-[12.5px] leading-relaxed">
            <b>Langkah 1 dari 2.</b> Masukkan NIK sesuai slip / surat penempatan dari HR. NIK diperiksa dulu sebelum form dibuka.
          </div>
          <Sec title="NIK">
            <div>
              <input class={`input input-lg w-full text-[15px] ${chk && chk.state === 'tidak_valid' ? 'input-error' : ''}`} inputMode="text" autoCapitalize="characters" maxLength={30} placeholder="mis. 2410587"
                value={f.nik} onInput={(e) => { set('nik', e.currentTarget.value.replace(/\s/g, '')); if (chk) setChk(null); }} autoFocus={!fromDoor} />
              {chk && chk.state === 'tidak_valid' && <div class="mt-2 rounded-xl bg-error/10 p-3 text-[12.5px] leading-relaxed text-error"><b>NIK tidak valid.</b> NIK berisi 3–30 huruf/angka tanpa spasi. Periksa slip dari HR.</div>}
              {chk && chk.state === 'terdaftar' && (
                <div class="mt-2 flex flex-col gap-2">
                  <div class="rounded-xl bg-success/10 p-3 text-[12.5px] leading-relaxed"><b>NIK ini sudah terdaftar.</b> Anda tidak perlu daftar lagi.</div>
                  <a class="btn btn-primary" href={`#/aktivasi?nik=${encodeURIComponent(chk.nik)}`}>Aktifkan akun (punya kode dari HR)</a>
                  <a class="btn btn-soft btn-primary" href="#/login">Sudah punya sandi? Masuk</a>
                  <a class="btn btn-outline btn-primary" href="#/lupa">Lupa password</a>
                </div>
              )}
              {chk && chk.state === 'menunggu' && (
                <div class="mt-2 flex flex-col gap-2">
                  <div class="rounded-xl bg-warning/15 p-3 text-[12.5px] leading-relaxed"><b>NIK ini sudah mendaftar</b> dan sedang menunggu verifikasi atasan / HR.</div>
                  {mineChk ? <a class="btn btn-soft btn-primary" href={`#/daftar/status?t=${mineChk.t}`}>Lihat status</a> : <div class="text-center text-xs text-base-content/60">Belum diproses? Hubungi atasan Anda.</div>}
                </div>
              )}
            </div>
          </Sec>
          {msg && <div role="alert" class="alert alert-error alert-soft text-sm">{msg}</div>}
          {!(chk && (chk.state === 'terdaftar' || chk.state === 'menunggu')) && (
            <button class="btn btn-primary btn-lg w-full text-[15px]" disabled={checking || !f.nik.trim()}><Busy busy={checking}>Periksa NIK</Busy></button>
          )}
          <p class="text-center text-sm"><a class="link link-hover text-base-content/60" href="#/login">← Kembali ke halaman masuk</a></p>
        </form>
      </div>
    );
  }

  const auto = f.department && f.role ? opt.auto[f.department][f.role] : null;
  const sales = f.department === 'Sales';
  const pickBrand = sales && !(auto && auto.brand);
  const ready = f.name.trim().length >= 2 && f.department && f.role && f.sup && (!sales || (f.zone && (!pickBrand || f.brand.trim())));

  const submit = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await rpc('reg_submit', { p: { nik: chk.nik, name: f.name, department: f.department, role: f.role, zone: f.zone || null, brand: pickBrand ? f.brand || null : null, supervisor_id: f.sup.id } });
      remember(r.token, chk.nik.toUpperCase(), f.name.trim());
      location.hash = `/daftar/status?t=${r.token}`;
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  };

  return (
    <div class="min-h-screen bg-base-200/50">
      <Head />
      <div class="mx-auto flex max-w-xl flex-col gap-3 p-4 pb-40">
        <div class={`rounded-xl px-3.5 py-3 text-[12.5px] leading-relaxed ${fromDoor ? 'bg-warning/20 text-warning-content' : 'bg-primary/10'}`}>
          {fromDoor ? <><b>QR ID card Anda belum terdaftar.</b> Isi sesuai data karyawan Anda. Setelah diverifikasi atasan / HR, ID card langsung bisa dipakai absen.</>
            : <><b>Langkah 2 dari 2.</b> Isi sesuai data karyawan Anda. Setelah disetujui atasan / HR, QR absen langsung muncul di halaman ini.</>}
        </div>

        <Sec title="Identitas">
          <div>
            <Lbl t="NIK" />
            <div class="flex items-center gap-2 rounded-xl border-[1.5px] border-base-300 bg-base-200/60 px-3 py-3 text-[15px]">
              <span class="flex-1">{chk.nik}</span><span class="rounded-md bg-success/15 px-1.5 py-0.5 text-[11px] font-bold text-success">{fromDoor ? 'dari QR' : 'diperiksa'}</span>
              {!fromDoor && <button type="button" class="link link-primary text-xs font-semibold" onClick={ubahNik}>Ubah</button>}
            </div>
          </div>
          <div>
            <Lbl t="Nama karyawan" hint="Sesuai KTP / ID card" />
            <input class="input input-lg w-full text-[15px]" maxLength={80} autoComplete="name" autoCapitalize="words" placeholder="Nama lengkap" value={f.name} onInput={(e) => set('name', e.currentTarget.value)} />
          </div>
        </Sec>

        <Sec title="Penempatan">
          <div><Lbl t="Bagian" /><Chips items={opt.departments.map((d) => [d, d])} value={f.department} onPick={(d) => setF((x) => ({ ...x, department: d, zone: d === 'Sales' ? x.zone : '', brand: d === 'Sales' ? x.brand : '', sup: x.department === d ? x.sup : null }))} /></div>
          <div><Lbl t="Jabatan" /><Chips items={ROLES} value={f.role} onPick={(r) => setF((x) => ({ ...x, role: r, sup: x.role === r ? x.sup : null }))} /></div>
          {f.department && (sales ? (<>
            <div><Lbl t="Zona" /><Chips items={opt.zones.map((z) => [z, z])} value={f.zone} onPick={(z) => set('zone', z)} /></div>
            {f.role && (pickBrand ? <div><Lbl t="Brand" hint="Brand / principal yang Anda pegang" /><Pick v={f.brand} ph="Pilih brand" onClick={() => setSheet('brand')} /></div>
              : <div><Lbl t="Brand" /><Auto v={auto.brand} why="Mengikuti bagian & jabatan" /></div>)}
          </>) : f.role && (<>
            <div><Lbl t="Zona" /><Auto v={auto.zone} why={`Mengikuti bagian ${f.department}`} /></div>
            <div><Lbl t="Brand" /><Auto v={auto.brand} why="Mengikuti bagian & jabatan" /></div>
          </>))}
          {auto && <div><Lbl t="Kategori" /><Auto v={auto.category} why={`Mengikuti bagian ${f.department}`} /></div>}
        </Sec>

        <Sec title="Atasan">
          <div><Lbl t="Atasan langsung" />
            <Pick v={f.sup && f.sup.name} ph={f.department && f.role ? 'Pilih nama atasan' : 'Pilih bagian & jabatan dulu'} onClick={() => f.department && f.role && setSheet('sup')} />
          </div>
        </Sec>
        {msg && <div role="alert" class="alert alert-error alert-soft text-sm">{msg}</div>}
      </div>

      <div class="fixed inset-x-0 bottom-0 border-t border-base-300 bg-base-100 px-4 pb-5 pt-3 shadow-[0_-4px_14px_rgba(0,0,0,.06)]">
        <div class="mx-auto max-w-xl">
          <button class="btn btn-primary btn-lg w-full text-[15px]" disabled={!ready || busy} onClick={submit}><Busy busy={busy}>Kirim data</Busy></button>
          <div class="mt-1.5 text-center text-[11.5px] text-base-content/60">{ready ? 'Data diverifikasi atasan / Manager / HR / Store Manager' : 'Tombol aktif setelah semua kolom terisi'}</div>
        </div>
      </div>

      {sheet === 'sup' && <SupSheet opt={opt} dept={f.department} role={f.role} value={f.sup && f.sup.id} onPick={(s) => { set('sup', s); setSheet(null); }} onClose={() => setSheet(null)} />}
      {sheet === 'brand' && <BrandSheet opt={opt} value={f.brand} onPick={(b) => { set('brand', b); setSheet(null); }} onClose={() => setSheet(null)} />}
    </div>
  );
}

function Step({ state, t, d }) {
  const c = state === 'done' ? 'bg-success text-success-content' : state === 'now' ? 'bg-primary text-primary-content' : state === 'bad' ? 'bg-error text-error-content' : 'bg-base-300';
  return (
    <div class="flex gap-3"><span class={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full text-[13px] font-extrabold ${c}`}>{state === 'done' ? '✓' : state === 'now' ? '•' : state === 'bad' ? '✕' : ''}</span>
      <div><b class={`text-sm ${state === 'next' ? 'text-base-content/50' : ''}`}>{t}</b><div class="text-xs leading-snug text-base-content/60">{d}</div></div></div>
  );
}

export function DaftarStatus({ query = {} }) {
  const token = query.t || (saved()[0] || {}).t;
  const [d, err, reload] = useData(['reg-status', token], () => rpc('reg_status', { p_token: token }), { enabled: !!token, refetchInterval: (q) => (q.state.data && q.state.data.status !== 'pending' ? false : 20_000) });
  const cv = useRef();
  const [png, setPng] = useState(null);
  useEffect(() => {
    if (d && d.qr && cv.current) {
      QRCode.toCanvas(cv.current, d.qr, { width: 230, margin: 2, errorCorrectionLevel: 'M' });
      QRCode.toDataURL(d.qr, { width: 720, margin: 3, errorCorrectionLevel: 'M' }).then(setPng).catch(() => {});
    }
  }, [d && d.qr]);

  if (!token) return <><Head sub="Status pendaftaran" /><div class="p-6 text-center text-sm text-base-content/60">Belum ada pendaftaran di HP ini. <a class="link link-primary" href="#/daftar">Isi form daftar</a></div></>;
  if (err) return <><Head sub="Status pendaftaran" /><div class="p-4"><ErrorBox error={err} onRetry={reload} /></div></>;
  if (d === undefined) return <><Head sub="Status pendaftaran" /><Spinner /></>;
  if (!d) return <><Head sub="Status pendaftaran" /><div class="p-6 text-center text-sm text-base-content/60">Pendaftaran tidak ditemukan. <a class="link link-primary" href="#/daftar">Isi form daftar</a></div></>;

  const first = d.name.split(' ')[0];
  const Rows = () => (
    <div class="rounded-2xl border border-base-300 bg-base-100 px-4 py-3 text-[13px] leading-7">
      {[['NIK', d.nik], ['Nama', d.name], ['Bagian', `${d.department} · ${d.role_label}`], d.zone && ['Zona', d.zone], d.brand && ['Brand', d.brand], ['Atasan', d.supervisor || '–']].filter(Boolean).map(([k, v]) => (
        <div class="flex justify-between gap-3"><span class="text-base-content/60">{k}</span><b class="text-right">{v}</b></div>
      ))}
    </div>
  );
  return (
    <div class="min-h-screen bg-base-200/50">
      <Head sub="Status pendaftaran" />
      <div class="mx-auto flex max-w-xl flex-col gap-4 p-4">
        {d.status === 'approved' ? (<>
          <div class="rounded-xl bg-success/15 px-3.5 py-3 text-[13px] leading-relaxed"><b>Disetujui {d.decided_by}{d.decided_at ? ` · ${jam(d.decided_at)}` : ''}.</b> Selamat bergabung, {first}!</div>
          {d.qr ? (
            <div class="flex flex-col items-center gap-2.5 rounded-2xl border border-base-300 bg-base-100 p-5">
              <b class="text-base">QR absen Anda</b>
              <div class="rounded-xl border border-base-300 bg-white p-1.5"><canvas ref={cv} width={230} height={230} class="block" aria-label="QR absen" /></div>
              <div class="text-center"><b class="text-[15px]">{d.name}</b><div class="text-xs text-base-content/60">NIK {d.nik} · {d.department} · {d.role_label}</div></div>
              <div class="text-center text-xs leading-relaxed text-base-content/60">Tunjukkan ke kamera tablet di pintu karyawan.<br />Naikkan kecerahan layar bila sulit terbaca.</div>
            </div>
          ) : <div class="rounded-xl bg-warning/15 p-3 text-sm">Data karyawan Anda sedang dinonaktifkan. Hubungi HR.</div>}
          <div class="flex gap-2">
            {png && <a class="btn btn-outline btn-primary flex-1" href={png} download={`QR absen ${d.nik}.png`}><Download size={16} /> Simpan QR</a>}
            {d.has_account ? <a class="btn btn-primary flex-1" href="#/">Buka aplikasi</a>
              : d.code ? <a class="btn btn-primary flex-1" href={`#/aktivasi?nik=${encodeURIComponent(d.nik)}&kode=${encodeURIComponent(d.code)}`}>Aktifkan akun</a> : null}
          </div>
          <div class="text-xs leading-relaxed text-base-content/60">Gambar QR tetap bisa dipakai tanpa internet. Saat ID card resmi jadi, QR di ID card juga langsung terbaca (dikenali dari NIK); QR ini tetap berlaku.{!d.has_account && d.code && <> <b>Aktifkan akun</b> untuk lihat jadwal & ajukan izin di aplikasi.</>}</div>
        </>) : (<>
          <div class="text-center">
            <div class={`inline-flex h-16 w-16 items-center justify-center rounded-full text-3xl font-black ${d.status === 'rejected' ? 'bg-error/15 text-error' : 'bg-success/15 text-success'}`}>{d.status === 'rejected' ? '✕' : '✓'}</div>
            <div class="mt-2.5 text-xl font-extrabold">{d.status === 'rejected' ? 'Pendaftaran ditolak' : 'Data terkirim'}</div>
            <div class="mt-1 text-[13px] text-base-content/60">{d.status === 'rejected' ? `Diproses ${d.decided_by || ''}` : `Terima kasih, ${first}. Simpan / buka lagi halaman ini untuk cek status.`}</div>
          </div>
          <div class="flex flex-col gap-3.5 rounded-2xl border border-base-300 bg-base-100 p-4">
            <Step state="done" t="Data dikirim" d={jam(d.created_at)} />
            {d.status === 'rejected'
              ? <Step state="bad" t="Ditolak" d={`${d.reason ? `Alasan: ${d.reason}. ` : ''}Hubungi atasan Anda atau HR.`} />
              : <Step state="now" t="Menunggu verifikasi" d={`Atasan Anda${d.supervisor ? ` (${d.supervisor})` : ''}, Manager, HR, atau Store Manager`} />}
            <Step state="next" t="QR absen aktif" d="Muncul otomatis di halaman ini setelah disetujui" />
          </div>
          <Rows />
          {d.status === 'pending' && <div class="rounded-xl bg-primary/10 px-3.5 py-3 text-[12.5px] leading-relaxed"><b>Sudah punya ID card?</b> Tetap scan di pintu seperti biasa. Scan pertama Anda hari ini otomatis masuk absensi setelah data disetujui.</div>}
          {d.status === 'rejected' && <a class="btn btn-outline btn-primary" href="#/daftar">Isi form lagi</a>}
        </>)}
        <a class="text-center text-xs text-base-content/50" href="#/daftar"><QrCode size={12} class="-mt-0.5 inline" /> Daftarkan karyawan lain dari HP ini</a>
      </div>
    </div>
  );
}
