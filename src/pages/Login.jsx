import { useState } from 'preact/hooks';
import { KeyRound, LogIn, Send, UserPlus } from 'lucide-preact';
import { supabase, nikToEmail, errMsg, DEMO, rpc } from '../lib/supabase.js';
import { DemoAccounts } from '../demo/DemoAccounts.jsx';

export function Brand({ title = 'Absensi', sub = 'Mitra10 Pasar Baru' }) {
  return (
    <div class="mb-4 mt-6 flex items-center gap-3">
      <img src="./icon.svg" alt="" width="56" height="56" />
      <div><div class="text-lg font-bold">{title}</div><div class="text-sm text-base-content/60">{sub}</div></div>
    </div>
  );
}

export default function Login() {
  const [nik, setNik] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    const { error } = await supabase.auth.signInWithPassword({ email: nikToEmail(nik), password: pw });
    setBusy(false);
    if (error) setErr(errMsg(error));
  };

  return (
    <div class="mx-auto max-w-md p-4">
      <Brand />
      {import.meta.env.VITE_DEMO === '1' && <DemoAccounts />}
      <form class="card card-border mb-3 bg-base-100" onSubmit={submit}>
        <div class="card-body gap-3 p-5">
          <h2 class="card-title">Masuk</h2>
          <label class="floating-label">
            <span>NIK/Salper</span>
            <input id="nik" class="input w-full" placeholder="NIK/Salper" value={nik} onInput={(e) => setNik(e.target.value)} autocomplete="username" autocapitalize="characters" required />
          </label>
          <label class="floating-label">
            <span>Kata sandi</span>
            <input id="pw" type="password" class="input w-full" placeholder="Kata sandi" value={pw} onInput={(e) => setPw(e.target.value)} autocomplete="current-password" required />
          </label>
          {err && <div role="alert" class="alert alert-error alert-soft text-sm">{err}</div>}
          <button class="btn btn-primary" disabled={busy}>{busy ? <span class="loading loading-spinner loading-sm" /> : <LogIn size={18} />} Masuk</button>
        </div>
      </form>
      <a class="btn btn-outline btn-primary mb-3 w-full border-2" href="#/daftar"><UserPlus size={18} /> Daftar karyawan baru</a>
      <a class="btn btn-outline btn-primary mb-3 w-full border-2" href="#/lupa"><KeyRound size={18} /> Lupa password</a>
      <p class="text-center text-sm text-base-content/60">Belum punya akun atau punya kode aktivasi dari HR? Pilih <b>Daftar karyawan baru</b>.</p>
    </div>
  );
}

// Halaman "Lupa kata sandi" (tanpa login).
export function Forgot() {
  const [nik, setNik] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [done, setDone] = useState(null);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { setDone(await rpc('request_password_reset', { p_nik: nik })); } catch (e2) { setErr(e2.message); }
    setBusy(false);
  };
  return (
    <div class="mx-auto max-w-md p-4">
      <Brand />
      <form class="card card-border mb-3 bg-base-100" onSubmit={submit}>
        <div class="card-body gap-3 p-5">
          <h2 class="card-title"><KeyRound size={20} /> Lupa password</h2>
          <p class="rounded-box bg-info/10 p-3 text-sm">Masukkan NIK/Salper Anda. Permintaan dikirim ke <b>Manager on duty dan HR</b>. Salah satu cukup memproses, tidak berjenjang.</p>
          <label class="floating-label"><span>NIK/Salper</span>
            <input class="input w-full" placeholder="NIK/Salper" value={nik} onInput={(e) => setNik(e.target.value)} autocapitalize="characters" required disabled={!!done} /></label>
          {err && <div role="alert" class="alert alert-error alert-soft text-sm">{err}</div>}
          {err && /tidak ditemukan/i.test(err) && <a class="btn btn-outline btn-primary" href="#/daftar">Belum terdaftar? Daftar karyawan baru</a>}
          {!done && <button class="btn btn-primary" disabled={busy}>{busy ? <span class="loading loading-spinner loading-sm" /> : <Send size={18} />} Kirim permintaan</button>}
          {done && <ResetSteps done={done} />}
        </div>
      </form>
      <p class="text-center text-sm"><a class="link link-hover text-base-content/60" href="#/login">← Kembali ke halaman masuk</a></p>
    </div>
  );
}


// Instruksi setelah permintaan reset terkirim: bawa ID card, temui Manager on duty / HR.
function ResetSteps({ done }) {
  const b = done.bertugas || { manager: [], hr: [] };
  const who = (label, names) => (
    <div class="rounded-box border border-base-300 bg-base-100 px-3 py-2">
      <b class="block">{label}</b>
      {names.length
        ? <span class="text-xs text-base-content/60">Sedang bertugas sekarang: <b class="text-success">● {names.join(', ')}</b></span>
        : <span class="text-xs text-base-content/60">Belum ada yang scan masuk saat ini</span>}
    </div>
  );
  const none = !b.manager.length && !b.hr.length;
  return (
    <>
      <div class="rounded-box border border-success/40 bg-success/10 p-3 text-sm"><b class="text-success">✓ Permintaan terkirim</b> · berlaku 24 jam</div>
      <div class="text-sm">
        <b>Langkah selanjutnya</b>
        <ol class="mt-1 list-decimal pl-5">
          <li><b>Bawa ID card</b> karyawan Anda.</li>
          <li>Temui <b>salah satu</b> yang sedang bertugas:</li>
        </ol>
        <div class="my-2 flex flex-col gap-1.5">
          {who('Manager on duty', b.manager)}
          {who('HR', b.hr)}
          {none && <div class="text-xs font-bold text-warning">Temui Manager atau HR saat jam kerja.</div>}
          <div class="text-xs text-base-content/60">Tidak perlu ke Team Leader dulu.</div>
        </div>
        <ol start="3" class="list-decimal pl-5">
          <li>Mereka memindai ID card Anda, lalu <b>kode reset + QR</b> tampil di HP mereka.</li>
          <li><b>Pindai QR itu</b> dengan HP Anda, lalu buat kata sandi baru.</li>
        </ol>
      </div>
    </>
  );
}
