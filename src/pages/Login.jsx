import { useState } from 'preact/hooks';
import { supabase, nikToEmail, errMsg } from '../lib/supabase.js';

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
    <div class="wrap narrow pad auth">
      <div class="brand"><img src="./icon.svg" alt="" width="56" height="56" /><div><b>Absensi</b><div class="muted">Mitra10 Pasar Baru</div></div></div>
      <form class="card" onSubmit={submit}>
        <h2>Masuk</h2>
        <label for="nik">NIK</label>
        <input id="nik" value={nik} onInput={(e) => setNik(e.target.value)} autocomplete="username" autocapitalize="characters" required />
        <label for="pw">Kata sandi</label>
        <input id="pw" type="password" value={pw} onInput={(e) => setPw(e.target.value)} autocomplete="current-password" required />
        {err && <p class="errtext">{err}</p>}
        <button class="btn" disabled={busy}>{busy ? 'Memproses…' : 'Masuk'}</button>
      </form>
      <div class="card">
        <b>Karyawan baru atau lupa kata sandi?</b>
        <p class="muted">Minta <b>kode aktivasi</b> ke HR, lalu buat kata sandi Anda.</p>
        <a class="btn ghost" href="#/aktivasi">Aktivasi akun</a>
      </div>
      <p class="muted center"><a href="#/kiosk">Mode tablet pintu karyawan</a></p>
    </div>
  );
}
