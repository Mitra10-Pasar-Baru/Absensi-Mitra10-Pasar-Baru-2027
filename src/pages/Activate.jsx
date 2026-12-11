import { useState } from 'preact/hooks';
import { ChevronLeft } from 'lucide-preact';
import { supabase, nikToEmail, errMsg, rpc } from '../lib/supabase.js';
import { Brand } from './Login.jsx';

export const PENDING_CLAIM = 'absensi-pending-claim';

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
      // Disimpan dulu: bila halaman termuat ulang tepat setelah akun dibuat, penyambungan dilanjutkan otomatis.
      try { sessionStorage.setItem(PENDING_CLAIM, JSON.stringify({ nik, code })); } catch { /* abaikan */ }
      let { data, error } = await supabase.auth.signUp({ email, password: pw });
      if (error && /already registered/i.test(error.message)) {
        // Akun sudah dibuat pada percobaan sebelumnya tetapi belum terhubung: coba masuk.
        ({ data, error } = await supabase.auth.signInWithPassword({ email, password: pw }));
        if (error && /Invalid login credentials/i.test(error.message)) {
          // Login lama belum tersambung & kata sandinya beda: hapus (sah karena kode aktivasi benar), buat ulang.
          const cleared = await rpc('reset_orphan_login', { p_nik: nik, p_code: code }).catch(() => false);
          if (cleared) ({ data, error } = await supabase.auth.signUp({ email, password: pw }));
        }
      }
      if (error) throw error;
      if (!data.session) throw new Error('Akun dibuat tetapi belum bisa masuk. Admin perlu mematikan "Confirm email" di Supabase (lihat README).');
      await rpc('claim_account', { p_nik: nik, p_code: code });
      try { sessionStorage.removeItem(PENDING_CLAIM); } catch { /* abaikan */ }
      location.hash = '/';
      location.reload();
    } catch (e2) {
      setErr(errMsg(e2));
      setBusy(false);
    }
  };

  const Err = () => err && <div role="alert" class="alert alert-error alert-soft text-sm">{err}</div>;
  return (
    <div class="mx-auto max-w-md p-4">
      <Brand title="Aktivasi akun" sub="Absensi Mitra10 Pasar Baru" />
      <ul class="steps mb-4 w-full text-xs">
        <li class="step step-primary">Cek kode</li>
        <li class={`step ${name ? 'step-primary' : ''}`}>Buat kata sandi</li>
      </ul>
      {!name ? (
        <form key="check" class="card card-border bg-base-100" onSubmit={check}>
          <div class="card-body gap-3 p-5">
            <p class="text-sm text-base-content/60">Masukkan NIK/Salper dan kode aktivasi 8 huruf dari slip HR atau atasan.</p>
            <label class="floating-label"><span>NIK/Salper</span>
              <input id="anik" class="input w-full" placeholder="NIK/Salper" value={nik} onInput={(e) => setNik(e.target.value)} required /></label>
            <label class="floating-label"><span>Kode aktivasi</span>
              <input id="acode" class="input w-full font-mono tracking-widest" placeholder="Kode aktivasi" value={code} onInput={(e) => setCode(e.target.value.toUpperCase())} maxLength={8} autocapitalize="characters" required /></label>
            <Err />
            <button class="btn btn-primary" disabled={busy}>{busy && <span class="loading loading-spinner loading-sm" />}Lanjut</button>
          </div>
        </form>
      ) : (
        <form key="finish" class="card card-border bg-base-100" onSubmit={finish}>
          <div class="card-body gap-3 p-5">
            <p>Halo, <b>{name}</b>. Buat kata sandi untuk masuk ke aplikasi.</p>
            <label class="floating-label"><span>Kata sandi baru (min. 6 karakter)</span>
              <input id="apw" type="password" class="input w-full" placeholder="Kata sandi baru (min. 6 karakter)" value={pw} onInput={(e) => setPw(e.target.value)} autocomplete="new-password" required /></label>
            <label class="floating-label"><span>Ulangi kata sandi</span>
              <input id="apw2" type="password" class="input w-full" placeholder="Ulangi kata sandi" value={pw2} onInput={(e) => setPw2(e.target.value)} autocomplete="new-password" required /></label>
            <Err />
            <button class="btn btn-primary" disabled={busy}>{busy && <span class="loading loading-spinner loading-sm" />}Aktifkan akun</button>
          </div>
        </form>
      )}
      <p class="mt-4 text-center text-sm"><a class="link link-hover inline-flex items-center" href="#/login"><ChevronLeft size={16} /> Kembali ke halaman masuk</a></p>
    </div>
  );
}
