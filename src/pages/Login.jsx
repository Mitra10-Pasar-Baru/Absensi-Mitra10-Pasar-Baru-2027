import { useState } from 'preact/hooks';
import { KeyRound, LogIn, Tablet } from 'lucide-preact';
import { supabase, nikToEmail, errMsg, DEMO } from '../lib/supabase.js';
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
            <span>NIK</span>
            <input id="nik" class="input w-full" placeholder="NIK" value={nik} onInput={(e) => setNik(e.target.value)} autocomplete="username" autocapitalize="characters" required />
          </label>
          <label class="floating-label">
            <span>Kata sandi</span>
            <input id="pw" type="password" class="input w-full" placeholder="Kata sandi" value={pw} onInput={(e) => setPw(e.target.value)} autocomplete="current-password" required />
          </label>
          {err && <div role="alert" class="alert alert-error alert-soft text-sm">{err}</div>}
          <button class="btn btn-primary" disabled={busy}>{busy ? <span class="loading loading-spinner loading-sm" /> : <LogIn size={18} />} Masuk</button>
        </div>
      </form>
      <div class="card card-border mb-3 bg-base-100">
        <div class="card-body p-5">
          <b>Karyawan baru atau lupa kata sandi?</b>
          <p class="text-sm text-base-content/60">Minta <b>kode aktivasi</b> ke HR, lalu buat kata sandi Anda.</p>
          <a class="btn btn-soft btn-primary" href="#/aktivasi"><KeyRound size={18} /> Aktivasi akun</a>
        </div>
      </div>
      <p class="text-center text-sm"><a class="link link-hover inline-flex items-center gap-1 text-base-content/60" href="#/kiosk"><Tablet size={14} /> Mode tablet pintu karyawan</a></p>
    </div>
  );
}
