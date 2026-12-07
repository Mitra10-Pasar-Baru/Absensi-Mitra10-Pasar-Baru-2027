// MODE DEMO SAJA: tombol masuk cepat per peran.
import { useState, useEffect } from 'preact/hooks';
import { LogIn, Tablet } from 'lucide-preact';
import { supabase, nikToEmail, errMsg } from '../lib/supabase.js';
// Dimuat dinamis & hanya di mode demo, agar database simulasi tidak ikut terbawa di build produksi.
const demoQuery = (q) => (import.meta.env.VITE_DEMO === '1' ? import('./backend.js').then((m) => m.demoQuery(q)) : Promise.reject(new Error('demo')));

const ROLE_NAME = { store_manager: 'Store Manager', manager: 'Manager', hr: 'HR', team_leader: 'Team Leader', staff: 'Staff' };
// Akun contoh dipilih dari data yang dimuat: Store Manager, semua Manager, HR,
// Team Leader dengan bawahan terbanyak, dan satu Staff-nya.
const PICK_SQL = `
with tl as (
  select t.id from employees t join employees s on s.supervisor_id = t.id and s.active
  where t.role = 'team_leader' and t.active and t.user_id is not null group by t.id order by count(*) desc, min(t.name) limit 1)
select nik, name, role::text as role from (
  select nik, name, role, role_level(role) as lv, name as k from employees
   where active and user_id is not null and role in ('store_manager', 'manager', 'hr')
  union all select nik, name, role, 2, '' from employees where id = (select id from tl)
  union all (select nik, name, role, 1, '' from employees where supervisor_id = (select id from tl) and role = 'staff'
              and active and user_id is not null order by name limit 1)
) x order by lv desc, k`;

export function DemoAccounts() {
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  const [accounts, setAccounts] = useState(null);
  useEffect(() => {
    demoQuery(PICK_SQL).then((rows) => setAccounts(rows.map((a) => ({ ...a, role: ROLE_NAME[a.role] }))))
      .catch((e) => setErr(errMsg(e)));
  }, []);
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
        <p class="text-sm text-base-content/70">{import.meta.env.VITE_DEMO_PUBLIK === '1' ? 'Data contoh (nama karangan), tersimpan di HP ini saja, tidak tersambung ke server.' : 'Data karyawan dari form data awal toko, tidak tersambung ke server.'} Kata sandi semua akun: <code>rahasia1</code></p>
        <div class="grid gap-2">
          {!accounts && <span class="loading loading-spinner loading-sm" />}
          {(accounts || []).map((a) => (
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
