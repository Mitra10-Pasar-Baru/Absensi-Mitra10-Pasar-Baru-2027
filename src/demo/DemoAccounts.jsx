// MODE DEMO SAJA: tombol masuk cepat per peran.
import { useState } from 'preact/hooks';
import { LogIn, Tablet } from 'lucide-preact';
import { supabase, nikToEmail, errMsg } from '../lib/supabase.js';

export const ACCOUNTS = [
  { nik: '019400', name: 'Erik Wijaya', role: 'Store Manager' },
  { nik: '025546', name: 'Riki Setiawan', role: 'Manager' },
  { nik: '006993', name: 'Danny Masrukhi Oktaniar', role: 'Manager' },
  { nik: '011584', name: 'Ismi Maulana', role: 'Manager' },
  { nik: '029689', name: 'Ratna Rahayu', role: 'HR' },
  { nik: 'TL001', name: 'Dewi Lestari', role: 'Team Leader' },
  { nik: 'ST001', name: 'Budi Santoso', role: 'Staff' },
];

export function DemoAccounts() {
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  const login = async (nik) => {
    setBusy(nik); setErr(null);
    const { error } = await supabase.auth.signInWithPassword({ email: nikToEmail(nik), password: 'rahasia1' });
    setBusy(null);
    if (error) setErr(errMsg(error));
  };
  return (
    <div class="card card-border mb-3 border-warning bg-warning/10">
      <div class="card-body gap-2 p-5">
        <b>Simulasi: masuk sebagai</b>
        <p class="text-sm text-base-content/70">Data contoh, tidak tersambung ke server. Kata sandi semua akun: <code>rahasia1</code></p>
        <div class="grid gap-2">
          {ACCOUNTS.map((a) => (
            <button key={a.nik} class="btn btn-sm justify-between" disabled={!!busy} onClick={() => login(a.nik)}>
              <span class="flex items-center gap-2">{busy === a.nik ? <span class="loading loading-spinner loading-xs" /> : <LogIn size={14} />}{a.name}</span>
              <span class="badge badge-ghost badge-sm">{a.role}</span>
            </button>
          ))}
        </div>
        <a class="btn btn-sm btn-soft btn-primary" href="#/kiosk"><Tablet size={14} /> Buka tablet pintu (scan absen)</a>
        {err && <div role="alert" class="alert alert-error alert-soft text-sm">{err}</div>}
      </div>
    </div>
  );
}
