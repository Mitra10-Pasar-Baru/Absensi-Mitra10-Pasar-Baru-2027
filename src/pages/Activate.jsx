import { useState } from 'preact/hooks';
import { supabase, nikToEmail, errMsg, rpc } from '../lib/supabase.js';

export default function Activate({ query }) {
  const [nik, setNik] = useState(query.nik || '');
  const [code, setCode] = useState(query.kode || '');
  const [name, setName] = useState(null);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  const check = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { setName(await rpc('check_activation', { p_nik: nik, p_code: code })); }
    catch (e2) { setErr(e2.message); }
    setBusy(false);
  };

  const finish = async (e) => {
    e.preventDefault(); setErr(null);
    if (pw.length < 6) return setErr('Kata sandi minimal 6 karakter.');
    if (pw !== pw2) return setErr('Kedua kata sandi tidak sama.');
    setBusy(true);
    try {
      const email = nikToEmail(nik);
      let { data, error } = await supabase.auth.signUp({ email, password: pw });
      if (error && /already registered/i.test(error.message)) {
        // Akun sudah dibuat pada percobaan sebelumnya tetapi belum terhubung: coba masuk.
        ({ data, error } = await supabase.auth.signInWithPassword({ email, password: pw }));
      }
      if (error) throw error;
      if (!data.session) throw new Error('Akun dibuat tetapi belum bisa masuk. Admin perlu mematikan "Confirm email" di Supabase (lihat README).');
      await rpc('claim_account', { p_nik: nik, p_code: code });
      location.hash = '/';
      location.reload();
    } catch (e2) {
      setErr(errMsg(e2));
      setBusy(false);
    }
  };

  return (
    <div class="wrap narrow pad auth">
      <div class="brand"><img src="./icon.svg" alt="" width="56" height="56" /><div><b>Aktivasi akun</b><div class="muted">Absensi Mitra10 Pasar Baru</div></div></div>
      {!name ? (
        <form class="card" key="check" onSubmit={check}>
          <p class="muted">Masukkan NIK dan kode aktivasi 8 huruf dari HR.</p>
          <label for="anik">NIK</label>
          <input id="anik" value={nik} onInput={(e) => setNik(e.target.value)} required />
          <label for="acode">Kode aktivasi</label>
          <input id="acode" value={code} onInput={(e) => setCode(e.target.value.toUpperCase())} maxLength={8} autocapitalize="characters" required />
          {err && <p class="errtext">{err}</p>}
          <button class="btn" disabled={busy}>{busy ? 'Memeriksa…' : 'Lanjut'}</button>
        </form>
      ) : (
        <form class="card" key="finish" onSubmit={finish}>
          <p>Halo, <b>{name}</b>. Buat kata sandi untuk masuk ke aplikasi.</p>
          <label for="apw">Kata sandi baru (min. 6 karakter)</label>
          <input id="apw" type="password" value={pw} onInput={(e) => setPw(e.target.value)} autocomplete="new-password" required />
          <label for="apw2">Ulangi kata sandi</label>
          <input id="apw2" type="password" value={pw2} onInput={(e) => setPw2(e.target.value)} autocomplete="new-password" required />
          {err && <p class="errtext">{err}</p>}
          <button class="btn" disabled={busy}>{busy ? 'Menyimpan…' : 'Aktifkan akun'}</button>
        </form>
      )}
      <p class="center"><a href="#/login">‹ Kembali ke halaman masuk</a></p>
    </div>
  );
}
