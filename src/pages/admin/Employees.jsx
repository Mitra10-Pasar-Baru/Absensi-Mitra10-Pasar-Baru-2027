import { useState } from 'preact/hooks';
import { UserPlus, IdCard, Search, KeyRound, RefreshCcw, Printer, Save } from 'lucide-preact';
import { bagian } from '../../lib/fmt.js';
import { useApp } from '../../app.jsx';
import { supabase, rpc, select } from '../../lib/supabase.js';
import { go, appUrl } from '../../lib/router.js';
import { refresh } from '../../lib/query.js';
import { ROLE_LABEL, ROLE_LEVEL } from '../../lib/fmt.js';
import { Bar, Card, Badge, Spinner, ErrorBox, Empty, useData, toast, Page, Field, Sheet } from '../../components/ui.jsx';
import QR from '../../components/QR.jsx';

const COLS = 'id,nik,name,role,department,zone,brand,category,supervisor_id,active,leave_quota,lp_pintu';
// Zona, Brand, Kategori: diisi bebas, dengan saran dari nilai yang sudah dipakai karyawan lain.
const EXTRA = [['zone', 'Zona', 'Misal: Zona A'], ['brand', 'Brand', 'Kosongkan bila tidak terkait brand'], ['category', 'Kategori', 'Misal: Cat, Elektrikal']];
const extraText = (e) => EXTRA.map(([k]) => e[k]).filter(Boolean).join(' · ');
const loadEmployees = () => select(supabase.from('employees').select(COLS).order('name'));

export default function Employees() {
  const [q, setQ] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [checked, setChecked] = useState({});
  const [stF, setStF] = useState('');
  const [deptF, setDeptF] = useState('');
  const [bulk, setBulk] = useState(null); // { qr, link }
  const [busy, setBusy] = useState(false);
  const [data, err, reload] = useData(['employees', 'admin'], async () => {
    const emps = await loadEmployees();
    const sec = await rpc('hr_employee_secrets', { p_ids: emps.map((e) => e.id) });
    const s = Object.fromEntries(sec.map((x) => [x.id, x]));
    return emps.map((e) => ({ ...e, ...s[e.id], id: e.id }));
  });
  const byId = data ? Object.fromEntries(data.map((e) => [e.id, e])) : {};
  const status = (e) => (!e.active ? 'nonaktif' : e.has_account ? 'aktif' : e.activation_pending ? 'terkirim' : 'belum');
  const grp = (e) => bagian(e.department, e.zone) || '–';
  const depts = data ? [...new Set(data.filter((e) => e.active && !e.lp_pintu).map(grp))].sort((a, b) => a.localeCompare(b, 'id', { numeric: true })) : [];
  const list = data ? data.filter((e) => (showInactive || e.active) && (!stF || status(e) === stF) && (!deptF || grp(e) === deptF) &&
    (!q || `${e.name} ${e.nik} ${e.department || ''} ${extraText(e)}`.toLowerCase().includes(q.toLowerCase()))) : [];
  const sel = Object.keys(checked).filter((k) => checked[k]);
  const selE = sel.map((id) => byId[id]).filter(Boolean);
  const canCode = selE.filter((e) => ['belum', 'terkirim'].includes(status(e)) && !e.lp_pintu);
  const canSlip = selE.filter((e) => status(e) === 'terkirim');
  const scope = data ? data.filter((e) => e.active && !e.lp_pintu && (!deptF || grp(e) === deptF)) : [];
  const cnt = (k) => scope.filter((e) => status(e) === k).length;
  const pickBelum = () => setChecked(Object.fromEntries(list.filter((e) => status(e) === 'belum').map((e) => [e.id, true])));
  const doBulk = async () => {
    setBusy(true);
    try {
      const ids = canCode.map((e) => e.id);
      const r = await rpc('hr_issue_activation_bulk', { p_ids: ids });
      toast(`${r.dibuat} kode aktivasi dibuat${r.dilewati ? ` · ${r.dilewati} dilewati` : ''}`);
      refresh('employees'); setChecked({});
      go(`/admin/slip?ids=${ids.join(',')}&qr=${bulk.qr ? 1 : 0}&link=${bulk.link ? 1 : 0}`); setBulk(null);
    } catch (e) { toast(e.message, 'bad'); }
    setBusy(false);
  };

  const account = (e) => !e.active ? <Badge kind="badge-neutral">Nonaktif</Badge>
    : e.has_account ? <Badge kind="badge-success">Aktif</Badge>
    : e.activation_pending ? <Badge kind="badge-warning">Kode terkirim</Badge>
    : <Badge kind="badge-neutral">Belum aktif</Badge>;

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
        <div class="mb-3 grid grid-cols-3 gap-2 text-center text-xs sm:max-w-md">
          {[['belum', 'Belum aktif', 'bg-base-200'], ['terkirim', 'Kode terkirim', 'bg-warning/15 text-warning-content'], ['aktif', 'Aktif', 'bg-success/15 text-success']].map(([k, l, c]) => (
            <button class={`rounded-box p-2 ${c} ${stF === k ? 'ring-2 ring-primary' : ''}`} onClick={() => setStF(stF === k ? '' : k)}><b class="block text-lg">{cnt(k)}</b>{l}</button>
          ))}
        </div>
        {deptF && scope.length > 0 && (
          <div class="mb-3 sm:max-w-md">
            <div class="flex h-2.5 overflow-hidden rounded-full bg-base-200"><span class="bg-success" style={{ width: `${(cnt('aktif') / scope.length) * 100}%` }} /><span class="bg-warning" style={{ width: `${(cnt('terkirim') / scope.length) * 100}%` }} /></div>
            <div class="mt-1 text-xs text-base-content/60">Progres aktivasi {deptF}: {cnt('aktif')} aktif · {cnt('terkirim')} kode terkirim · {cnt('belum')} belum</div>
          </div>
        )}
        <div class="mb-3 flex flex-wrap items-center gap-2">
          <select class="select select-sm w-auto" value={deptF} onChange={(e) => setDeptF(e.target.value)} aria-label="Bagian"><option value="">Semua bagian</option>{depts.map((d) => <option>{d}</option>)}</select>
          <button class="btn btn-sm btn-ghost" onClick={pickBelum}>Pilih semua yang belum aktif</button>
          <button class="btn btn-sm btn-primary" disabled={!canCode.length} onClick={() => setBulk({ qr: true, link: true })}><KeyRound size={16} /> Buat kode &amp; cetak slip ({canCode.length})</button>
          <button class="btn btn-sm btn-soft" disabled={!canSlip.length} onClick={() => go(`/admin/slip?ids=${canSlip.map((e) => e.id).join(',')}&qr=1&link=1`)}><Printer size={16} /> Cetak ulang slip ({canSlip.length})</button>
        </div>
        <label class="label mb-2 cursor-pointer gap-2 text-sm"><input type="checkbox" class="toggle toggle-sm" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Tampilkan yang nonaktif</label>
        <ErrorBox error={err} onRetry={reload} />
        {!data ? <Spinner /> : list.length ? (
          <div class="overflow-x-auto rounded-box border border-base-300 bg-base-100">
            <table class="table table-sm">
              <thead><tr>
                <th><input type="checkbox" class="checkbox checkbox-sm" aria-label="Pilih semua" onChange={(e) => setChecked(Object.fromEntries(list.map((x) => [x.id, e.target.checked])))} /></th>
                <th>Nama</th><th>NIK/Salper</th><th>Peran</th><th>Bagian</th><th>Atasan langsung</th><th>Akun</th>
              </tr></thead>
              <tbody>
                {list.map((e) => (
                  <tr class={`hover:bg-base-200/50 ${e.active && status(e) !== 'aktif' ? '' : 'opacity-60'}`}>
                    <td><input type="checkbox" class="checkbox checkbox-sm" checked={!!checked[e.id]} onChange={(ev) => setChecked({ ...checked, [e.id]: ev.target.checked })} aria-label={`Pilih ${e.name}`} /></td>
                    <td><a class="link link-primary font-semibold no-underline" href={`#/admin/karyawan/${e.id}`}>{e.name}</a>{extraText(e) && <div class="text-xs text-base-content/50">{extraText(e)}</div>}</td>
                    <td>{e.nik}</td><td>{ROLE_LABEL[e.role]}</td><td>{e.department || '–'}</td>
                    <td>{e.supervisor_id ? (byId[e.supervisor_id] || {}).name : '–'}</td>
                    <td>{account(e)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>Belum ada karyawan.</Empty>}
        {bulk && (
          <Sheet title={`Buat kode aktivasi untuk ${canCode.length} karyawan?`} onClose={() => setBulk(null)}>
            <div class="grid grid-cols-[100px_1fr] gap-2 text-sm">
              <span class="text-base-content/60">Karyawan</span><b>{canCode.length} orang{deptF ? ` · ${deptF}` : ''}</b>
              <span class="text-base-content/60">Berlaku</span><b>7 hari</b>
              <span class="text-base-content/60">Kode lama</span><b>{canCode.filter((e) => status(e) === 'terkirim').length} orang diganti kode baru</b>
            </div>
            {selE.length > canCode.length && <p class="mt-2 text-xs text-base-content/60">{selE.length - canCode.length} karyawan yang sudah aktif / nonaktif tidak ikut, agar akunnya tidak terputus.</p>}
            <div class="mt-3 text-sm font-bold">Format slip</div>
            <label class="mt-1 flex items-center gap-2 text-sm"><input type="checkbox" class="checkbox checkbox-sm" checked={bulk.qr} onChange={(e) => setBulk({ ...bulk, qr: e.target.checked })} /> Sertakan QR absen (NIK/Salper)</label>
            <label class="mt-1 flex items-center gap-2 text-sm"><input type="checkbox" class="checkbox checkbox-sm" checked={bulk.link} onChange={(e) => setBulk({ ...bulk, link: e.target.checked })} /> Sertakan QR link aktivasi</label>
            <div role="alert" class="alert alert-warning alert-soft mt-3 text-xs">Slip bisa dicetak ulang selama kode masih berlaku (filter "Kode terkirim" → Cetak ulang slip).</div>
            <div class="modal-action">
              <button class="btn" onClick={() => setBulk(null)}>Batal</button>
              <button class="btn btn-primary" disabled={busy} onClick={doBulk}>{busy && <span class="loading loading-spinner loading-sm" />}Buat kode &amp; tampilkan slip</button>
            </div>
          </Sheet>
        )}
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
  const [wasReset, setWasReset] = useState(false);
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
    setWasReset(!!hasAcc); setAsk(null);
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
                <p class="mt-2 text-xs text-base-content/60">Minta karyawan memindai QR ini dengan kamera HP, atau buka aplikasi → Aktivasi akun → isi NIK/Salper {f.nik} dan kode di atas.</p>
                <a class="btn btn-sm btn-outline btn-primary mt-2" href={`#/admin/slip?ids=${params.id}&qr=1&link=1&reset=${wasReset ? 1 : 0}`}><Printer size={16} /> Cetak slip{wasReset ? ' reset kata sandi' : ' aktivasi'}</a>
              </div>
            ) : <button class="btn btn-soft btn-primary" onClick={() => (hasAcc ? setAsk('reset') : issue())}><KeyRound size={18} /> {hasAcc ? 'Reset kata sandi & cetak slip' : 'Buat kode aktivasi'}</button>}
          </Card>
          <Card>
            <b>QR absen</b>
            <p class="text-sm text-base-content/60">QR pribadi untuk scan di tablet pintu. Ganti bila ID card hilang atau QR dipinjamkan.</p>
            <div class="grid grid-cols-2 gap-2">
              <a class="btn btn-soft" href={`#/admin/kartu?ids=${params.id}`}><Printer size={18} /> Cetak ID card</a>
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
              <QR value={e.nik} size={150} margin={1} bare />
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


// Slip aktivasi / reset kata sandi, 4 per halaman A4.
export function ActivationSlips({ query }) {
  const ids = (query.ids || '').split(',').filter(Boolean);
  const withQr = query.qr !== '0'; const withLink = query.link !== '0'; const reset = query.reset === '1';
  const [data, err] = useData(['slips', query.ids], () => rpc('hr_activation_slips', { p_ids: ids }), { staleTime: 0 });
  const until = (t) => new Date(t).toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <>
      <div class="noprint"><Bar title={`Slip ${reset ? 'reset kata sandi' : 'aktivasi'}${data ? ` · ${data.length}` : ''}`} backTo="/admin/karyawan" right={<button class="btn btn-sm btn-primary" onClick={() => print()}><Printer size={16} /> Cetak / Simpan PDF</button>} /></div>
      <ErrorBox error={err} />
      {!data ? <Spinner /> : !data.length ? <div class="p-4"><Empty>Tidak ada kode yang masih berlaku untuk karyawan terpilih.</Empty></div> : (
        <div class="flex flex-col items-center gap-[3mm] p-4 print:p-0">
          {data.map((e) => (
            <div class="slip flex gap-[4mm] rounded-lg border-2 border-dashed border-gray-400 bg-white p-[4mm] text-gray-900">
              <div class="flex min-w-0 flex-1 flex-col gap-[1mm]">
                <div class="flex items-center justify-between gap-2"><b class="text-[10pt] text-[#0b4ea2]">MITRA10 PASAR BARU · APLIKASI ABSENSI</b>
                  <span class={`rounded px-2 py-0.5 text-[8pt] font-bold ${reset ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-800'}`}>{reset ? 'RESET KATA SANDI' : 'AKTIVASI AKUN'}</span></div>
                <b class="text-[14pt] leading-tight">{e.name}</b>
                <div class="text-[9pt] text-gray-600">NIK/Salper {e.nik} · {e.bagian || e.role_label}</div>
                <div class="mt-[1mm] text-[8pt] text-gray-500">KODE {reset ? 'RESET' : 'AKTIVASI'}</div>
                <div class="w-max rounded bg-blue-50 px-3 py-0.5 font-mono text-[22pt] font-extrabold tracking-[0.2em]">{e.code}</div>
                <div class="text-[8.5pt] font-bold text-amber-700">Berlaku sampai {until(e.expires)}</div>
                <ol class="mt-[1mm] list-decimal pl-4 text-[8.5pt] leading-snug">
                  <li>{withLink ? 'Pindai QR "Aktivasi" dengan kamera HP, atau buka ' : 'Buka '}<b>Sales Center → Absensi</b></li>
                  <li>Pilih <b>Aktivasi akun</b>, isi NIK/Salper &amp; kode di atas</li>
                  <li>Buat kata sandi sendiri · berikutnya masuk pakai NIK/Salper + kata sandi</li>
                </ol>
              </div>
              {(withLink || withQr) && (
                <div class="flex flex-col items-center justify-center gap-[1mm] text-center text-[7pt] text-gray-500">
                  {withLink && <><QR value={appUrl(`/aktivasi?nik=${encodeURIComponent(e.nik)}&kode=${e.code}`)} size={96} margin={1} bare /><span>Aktivasi</span></>}
                  {withQr && <><QR value={e.nik} size={96} margin={1} bare /><span>QR absen</span></>}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <p class="noprint px-4 text-xs text-base-content/50">4 slip per halaman A4 · cetak skala 100% · gunting di garis putus-putus.</p>
    </>
  );
}
