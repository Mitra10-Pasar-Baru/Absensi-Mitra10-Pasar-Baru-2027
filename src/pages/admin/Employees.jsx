import { useState } from 'preact/hooks';
import { UserPlus, IdCard, Search, KeyRound, RefreshCcw, Printer, Save } from 'lucide-preact';
import { useApp } from '../../app.jsx';
import { supabase, rpc, select } from '../../lib/supabase.js';
import { go, appUrl } from '../../lib/router.js';
import { refresh } from '../../lib/query.js';
import { ROLE_LABEL, ROLE_LEVEL } from '../../lib/fmt.js';
import { Bar, Card, Badge, Spinner, ErrorBox, Empty, useData, toast, Page, Field, Sheet } from '../../components/ui.jsx';
import QR from '../../components/QR.jsx';

const COLS = 'id,nik,name,role,department,zone,brand,category,supervisor_id,active,leave_quota';
// Zona, Brand, Kategori: diisi bebas, dengan saran dari nilai yang sudah dipakai karyawan lain.
const EXTRA = [['zone', 'Zona', 'Misal: Zona A'], ['brand', 'Brand', 'Kosongkan bila tidak terkait brand'], ['category', 'Kategori', 'Misal: Cat, Elektrikal']];
const extraText = (e) => EXTRA.map(([k]) => e[k]).filter(Boolean).join(' · ');
const loadEmployees = () => select(supabase.from('employees').select(COLS).order('name'));

export default function Employees() {
  const [q, setQ] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [checked, setChecked] = useState({});
  const [data, err, reload] = useData(['employees', 'admin'], async () => {
    const emps = await loadEmployees();
    const sec = await rpc('hr_employee_secrets', { p_ids: emps.map((e) => e.id) });
    const s = Object.fromEntries(sec.map((x) => [x.id, x]));
    return emps.map((e) => ({ ...e, ...s[e.id], id: e.id }));
  });
  const byId = data ? Object.fromEntries(data.map((e) => [e.id, e])) : {};
  const list = data ? data.filter((e) => (showInactive || e.active) &&
    (!q || `${e.name} ${e.nik} ${e.department || ''} ${extraText(e)}`.toLowerCase().includes(q.toLowerCase()))) : [];
  const sel = Object.keys(checked).filter((k) => checked[k]);

  const account = (e) => !e.active ? <Badge kind="badge-neutral">Nonaktif</Badge>
    : e.has_account ? <Badge kind="badge-success">Aktif</Badge>
    : e.activation_pending ? <Badge kind="badge-warning">Menunggu aktivasi</Badge>
    : <Badge kind="badge-error">Belum ada kode</Badge>;

  return (
    <>
      <Bar title="Karyawan" backTo="/menu" />
      <Page>
        <div class="mb-3 flex flex-wrap items-center gap-2">
          <a class="btn btn-sm btn-primary" href="#/admin/karyawan/baru"><UserPlus size={16} /> Tambah karyawan</a>
          <button class="btn btn-sm btn-soft" disabled={!sel.length} onClick={() => go(`/admin/kartu?ids=${sel.join(',')}`)}><IdCard size={16} /> Cetak ID card ({sel.length})</button>
          <span class="flex-1" />
          <label class="input input-sm w-full sm:w-64"><Search size={14} class="opacity-50" />
            <input type="search" placeholder="Cari nama / NIK / bagian / zona / brand" value={q} onInput={(e) => setQ(e.target.value)} /></label>
        </div>
        <label class="label mb-2 cursor-pointer gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Tampilkan yang nonaktif</label>
        <ErrorBox error={err} onRetry={reload} />
        {!data ? <Spinner /> : list.length ? (
          <div class="overflow-x-auto rounded-box border border-base-300 bg-base-100">
            <table class="table table-sm">
              <thead><tr>
                <th><input type="checkbox" class="checkbox checkbox-sm" aria-label="Pilih semua" onChange={(e) => setChecked(Object.fromEntries(list.map((x) => [x.id, e.target.checked])))} /></th>
                <th>Nama</th><th>NIK</th><th>Peran</th><th>Bagian</th><th>Atasan langsung</th><th>Akun</th>
              </tr></thead>
              <tbody>
                {list.map((e) => (
                  <tr class={`hover:bg-base-200/50 ${e.active ? '' : 'opacity-50'}`}>
                    <td><input type="checkbox" class="checkbox checkbox-sm" checked={!!checked[e.id]} onChange={(ev) => setChecked({ ...checked, [e.id]: ev.target.checked })} aria-label={`Pilih ${e.name}`} /></td>
                    <td><a class="link link-primary font-semibold no-underline" href={`#/admin/karyawan/${e.id}`}>{e.name}</a></td>
                    <td>{e.nik}</td><td>{ROLE_LABEL[e.role]}</td><td>{e.department || '–'}{extraText(e) && <div class="text-xs text-base-content/50">{extraText(e)}</div>}</td>
                    <td>{e.supervisor_id ? (byId[e.supervisor_id] || {}).name : '–'}</td>
                    <td>{account(e)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>Belum ada karyawan.</Empty>}
        <p class="mt-2 text-xs text-base-content/50">Atasan langsung adalah orang yang menyetujui pengajuan karyawan tersebut. Peran atasan harus lebih tinggi: Staff → Team Leader → Manager/HR → Store Manager.</p>
      </Page>
    </>
  );
}

export function EmployeeEdit({ params }) {
  const { profile: me } = useApp();
  const isNew = params.id === 'baru';
  const [form, setForm] = useState(null);
  const [code, setCode] = useState(null);
  const [ask, setAsk] = useState(null); // konfirmasi: 'reset' | 'qr'
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [data, loadErr] = useData(['employees', 'edit', params.id], async () => {
    const emps = await loadEmployees();
    const e = isNew ? { nik: '', name: '', role: 'staff', department: '', zone: '', brand: '', category: '', supervisor_id: '', active: true, leave_quota: 12 } : emps.find((x) => x.id === params.id);
    if (!e) throw new Error('Karyawan tidak ditemukan');
    const sec = isNew ? null : (await rpc('hr_employee_secrets', { p_ids: [e.id] }))[0];
    return { emps, sec, e };
  }, { staleTime: 0 });

  if (loadErr) return <><Bar title="Karyawan" backTo="/admin/karyawan" /><Page><ErrorBox error={loadErr} /></Page></>;
  if (!data) return <Spinner />;
  const f = form || { ...data.e, supervisor_id: data.e.supervisor_id || '' };

  const set = (k) => (e) => setForm({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const roles = Object.keys(ROLE_LABEL).filter((r) => r !== 'store_manager' || me.role === 'store_manager' || f.role === 'store_manager');
  const supOptions = data.emps.filter((e) => e.active && e.id !== f.id && ROLE_LEVEL[e.role] > ROLE_LEVEL[f.role]);
  const depts = [...new Set(data.emps.map((e) => e.department).filter(Boolean))].sort();

  const save = async (ev) => {
    ev.preventDefault(); setBusy(true); setErr(null);
    try {
      const id = await rpc('hr_save_employee', { p: { ...f, id: isNew ? null : params.id } });
      toast('Tersimpan'); setForm(null); refresh('employees', 'profile');
      if (isNew) go(`/admin/karyawan/${id}`);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const issue = async () => {
    setAsk(null);
    try { setCode(await rpc('hr_issue_activation', { p_emp: params.id })); refresh('employees'); } catch (e) { toast(e.message, 'bad'); }
  };
  const regen = async () => {
    setAsk(null);
    try { await rpc('hr_regenerate_qr', { p_emp: params.id }); toast('QR baru dibuat. Cetak ulang ID card.'); } catch (e) { toast(e.message, 'bad'); }
  };
  const actUrl = code && appUrl(`/aktivasi?nik=${encodeURIComponent(f.nik)}&kode=${code}`);
  const hasAcc = data.sec && data.sec.has_account;

  return (
    <>
      <Bar title={isNew ? 'Tambah karyawan' : f.name} backTo="/admin/karyawan" />
      <Page class="max-w-2xl">
        <form onSubmit={save} class="card card-border mb-3 bg-base-100"><div class="card-body p-4">
          <div class="grid gap-x-3 sm:grid-cols-2">
            <Field label="NIK" id="enik"><input id="enik" class="input w-full" value={f.nik} onInput={set('nik')} required pattern="[A-Za-z0-9._\-]{3,30}" title="3–30 huruf/angka, tanpa spasi" /></Field>
            <Field label="Nama lengkap" id="ename"><input id="ename" class="input w-full" value={f.name} onInput={set('name')} required /></Field>
            <Field label="Peran" id="erole">
              <select id="erole" class="select w-full" value={f.role} onChange={set('role')}>{roles.map((r) => <option value={r}>{ROLE_LABEL[r]}</option>)}</select>
            </Field>
            <Field label="Bagian / tim" id="edept">
              <input id="edept" class="input w-full" list="depts" value={f.department || ''} onInput={set('department')} placeholder="Misal: Kasir, Gudang" />
              <datalist id="depts">{depts.map((d) => <option value={d} />)}</datalist>
            </Field>
            {EXTRA.map(([k, label, ph]) => (
              <Field label={label} id={`e${k}`}>
                <input id={`e${k}`} class="input w-full" list={`l${k}`} maxLength={40} value={f[k] || ''} onInput={set(k)} placeholder={ph} />
                <datalist id={`l${k}`}>{[...new Set(data.emps.map((e) => e[k]).filter(Boolean))].sort().map((d) => <option value={d} />)}</datalist>
              </Field>
            ))}
          </div>
          {f.role !== 'store_manager' && (
            <Field label="Atasan langsung (yang menyetujui pengajuannya)" id="esup">
              <select id="esup" class="select w-full" value={f.supervisor_id} onChange={set('supervisor_id')} required>
                <option value="">Pilih atasan…</option>
                {supOptions.map((e) => <option value={e.id}>{e.name} · {ROLE_LABEL[e.role]}{e.department ? ` · ${e.department}` : ''}</option>)}
              </select>
            </Field>
          )}
          <div class="grid items-end gap-x-3 sm:grid-cols-2">
            <Field label="Jatah cuti per tahun (hari)" id="eq"><input id="eq" type="number" min="0" max="60" class="input w-full" value={f.leave_quota} onInput={set('leave_quota')} /></Field>
            {!isNew && <label class="label mb-3 cursor-pointer gap-2"><input type="checkbox" class="toggle toggle-success" checked={f.active} onChange={set('active')} /> Masih aktif bekerja</label>}
          </div>
          {err && <div role="alert" class="alert alert-error alert-soft text-sm">{err}</div>}
          <button class="btn btn-primary mt-2" disabled={busy}>{busy ? <span class="loading loading-spinner loading-sm" /> : <Save size={18} />} Simpan</button>
        </div></form>

        {!isNew && (<>
          <Card>
            <b>Akun aplikasi</b>
            <p class="text-sm text-base-content/60">{hasAcc ? 'Karyawan sudah mengaktifkan akun.' : data.sec && data.sec.activation_pending ? 'Kode aktivasi sudah dibuat, menunggu karyawan.' : 'Belum ada kode aktivasi.'}</p>
            {code ? (
              <div class="flex flex-col items-center text-center">
                <p>Kode aktivasi untuk <b>{f.name}</b> (berlaku 7 hari):</p>
                <div class="my-2 font-mono text-3xl font-extrabold tracking-[0.3em]">{code}</div>
                <QR value={actUrl} size={200} />
                <p class="mt-2 text-xs text-base-content/60">Minta karyawan memindai QR ini dengan kamera HP, atau buka aplikasi → Aktivasi akun → isi NIK {f.nik} dan kode di atas. Kode hanya ditampilkan sekali.</p>
              </div>
            ) : <button class="btn btn-soft btn-primary" onClick={() => (hasAcc ? setAsk('reset') : issue())}><KeyRound size={18} /> {hasAcc ? 'Reset kata sandi (buat kode baru)' : 'Buat kode aktivasi'}</button>}
          </Card>
          <Card>
            <b>QR absen</b>
            <p class="text-sm text-base-content/60">QR pribadi untuk scan di tablet pintu. Ganti bila ID card hilang atau QR dipinjamkan.</p>
            <div class="grid grid-cols-2 gap-2">
              <a class="btn btn-soft" href={`#/admin/kartu?ids=${params.id}`}><Printer size={18} /> Cetak ID card</a>
              <button class="btn btn-soft btn-warning" onClick={() => setAsk('qr')}><RefreshCcw size={18} /> Ganti QR</button>
            </div>
          </Card>
        </>)}
        {ask && (
          <Sheet title={ask === 'reset' ? 'Reset kata sandi?' : 'Ganti QR absen?'} onClose={() => setAsk(null)}>
            <p>{ask === 'reset' ? `${f.name} sudah punya akun. Membuat kode baru akan menghapus kata sandi lamanya.` : 'QR absen lama (di HP dan ID card) tidak akan berlaku lagi.'}</p>
            <div class="modal-action">
              <button class="btn" onClick={() => setAsk(null)}>Batal</button>
              <button class="btn btn-warning" onClick={ask === 'reset' ? issue : regen}>Lanjutkan</button>
            </div>
          </Sheet>
        )}
      </Page>
    </>
  );
}

export function IdCards({ query }) {
  const ids = (query.ids || '').split(',').filter(Boolean);
  const [data, err] = useData(['idcards', query.ids], async () => {
    const [emps, sec] = await Promise.all([
      select(supabase.from('employees').select(COLS).in('id', ids)),
      rpc('hr_employee_secrets', { p_ids: ids }),
    ]);
    const s = Object.fromEntries(sec.map((x) => [x.id, x.qr_token]));
    return emps.map((e) => ({ ...e, qr: s[e.id] })).sort((a, b) => a.name.localeCompare(b.name));
  });
  return (
    <>
      <div class="noprint"><Bar title="Cetak ID card" backTo="/admin/karyawan" right={<button class="btn btn-sm btn-primary" onClick={() => print()}><Printer size={16} /> Cetak</button>} /></div>
      <ErrorBox error={err} />
      {!data ? <Spinner /> : (
        <div class="flex flex-wrap justify-center gap-2 p-4 print:p-0">
          {data.map((e) => (
            <div class="idcard flex flex-col items-center gap-1 rounded-lg border border-dashed border-gray-400 bg-white p-[3mm] text-center text-gray-900">
              <div class="w-full rounded bg-[#1f6feb] py-1 text-[11px] font-bold text-white">Mitra10 Pasar Baru</div>
              <QR value={e.qr} size={150} margin={1} bare />
              <b class="text-[13px] leading-tight">{e.name}</b>
              <div class="text-[11px]">NIK {e.nik} · {ROLE_LABEL[e.role]}</div>
              {e.department && <div class="text-[11px]">{e.department}</div>}
            </div>
          ))}
        </div>
      )}
      <p class="noprint px-4 text-xs text-base-content/50">Ukuran kartu 54 × 86 mm. Gunakan kertas A4; potong sesuai garis.</p>
    </>
  );
}
