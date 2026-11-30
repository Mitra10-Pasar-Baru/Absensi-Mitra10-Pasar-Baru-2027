import { useState } from 'preact/hooks';
import { useApp } from '../../app.jsx';
import { supabase, rpc, select } from '../../lib/supabase.js';
import { go, appUrl } from '../../lib/router.js';
import { ROLE_LABEL, ROLE_LEVEL } from '../../lib/fmt.js';
import { Bar, Card, Pill, Spinner, ErrorBox, Empty, useLoad, toast } from '../../components/ui.jsx';
import QR from '../../components/QR.jsx';

const COLS = 'id,nik,name,role,department,supervisor_id,active,leave_quota';
const loadEmployees = () => select(supabase.from('employees').select(COLS).order('name'));

export default function Employees() {
  const [q, setQ] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [checked, setChecked] = useState({});
  const [data, err, reload] = useLoad(async () => {
    const emps = await loadEmployees();
    const sec = await rpc('hr_employee_secrets', { p_ids: emps.map((e) => e.id) });
    const s = Object.fromEntries(sec.map((x) => [x.id, x]));
    return emps.map((e) => ({ ...e, ...s[e.id], id: e.id }));
  });
  const byId = data ? Object.fromEntries(data.map((e) => [e.id, e])) : {};
  const list = data ? data.filter((e) => (showInactive || e.active) &&
    (!q || `${e.name} ${e.nik} ${e.department || ''}`.toLowerCase().includes(q.toLowerCase()))) : [];
  const sel = Object.keys(checked).filter((k) => checked[k]);

  return (
    <>
      <Bar title="Karyawan" backTo="/menu" />
      <div class="pad">
        <div class="toolbar">
          <a class="btn sm" href="#/admin/karyawan/baru">+ Tambah karyawan</a>
          <button class="btn ghost sm" disabled={!sel.length} onClick={() => go(`/admin/kartu?ids=${sel.join(',')}`)}>Cetak ID card QR ({sel.length})</button>
          <span class="grow" />
          <input placeholder="Cari nama / NIK / bagian" value={q} onInput={(e) => setQ(e.target.value)} style="max-width:260px" />
        </div>
        <label class="check"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Tampilkan yang nonaktif</label>
        <ErrorBox error={err} onRetry={reload} />
        {!data ? <Spinner /> : list.length ? (
          <div class="grid">
            <table>
              <thead><tr>
                <th><input type="checkbox" aria-label="Pilih semua" onChange={(e) => setChecked(Object.fromEntries(list.map((x) => [x.id, e.target.checked])))} /></th>
                <th>Nama</th><th>NIK</th><th>Peran</th><th>Bagian</th><th>Atasan langsung</th><th>Akun</th>
              </tr></thead>
              <tbody>
                {list.map((e) => (
                  <tr class={e.active ? '' : 'dim'}>
                    <td><input type="checkbox" checked={!!checked[e.id]} onChange={(ev) => setChecked({ ...checked, [e.id]: ev.target.checked })} aria-label={`Pilih ${e.name}`} /></td>
                    <td style="text-align:left"><a href={`#/admin/karyawan/${e.id}`}><b>{e.name}</b></a></td>
                    <td>{e.nik}</td><td>{ROLE_LABEL[e.role]}</td><td>{e.department || '–'}</td>
                    <td>{e.supervisor_id ? (byId[e.supervisor_id] || {}).name : '–'}</td>
                    <td>{!e.active ? <Pill kind="p-muted">Nonaktif</Pill> : e.has_account ? <Pill kind="p-ok">Aktif</Pill> : e.activation_pending ? <Pill kind="p-warn">Menunggu aktivasi</Pill> : <Pill kind="p-bad">Belum ada kode</Pill>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>Belum ada karyawan.</Empty>}
        <p class="muted xs">Atasan langsung adalah orang yang menyetujui pengajuan karyawan tersebut. Peran atasan harus lebih tinggi: Staff → Team Leader → Manager/HR → Store Manager.</p>
      </div>
    </>
  );
}

export function EmployeeEdit({ params }) {
  const { profile: me } = useApp();
  const isNew = params.id === 'baru';
  const [form, setForm] = useState(null);
  const [code, setCode] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [data, loadErr, reload] = useLoad(async () => {
    const emps = await loadEmployees();
    const e = isNew ? { nik: '', name: '', role: 'staff', department: '', supervisor_id: '', active: true, leave_quota: 12 } : emps.find((x) => x.id === params.id);
    if (!e) throw new Error('Karyawan tidak ditemukan');
    let sec = null;
    if (!isNew) sec = (await rpc('hr_employee_secrets', { p_ids: [e.id] }))[0];
    setForm({ ...e, supervisor_id: e.supervisor_id || '' });
    return { emps, sec };
  }, [params.id]);

  if (loadErr) return <><Bar title="Karyawan" backTo="/admin/karyawan" /><div class="pad"><ErrorBox error={loadErr} /></div></>;
  if (!data || !form) return <Spinner />;

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const roles = Object.keys(ROLE_LABEL).filter((r) => r !== 'store_manager' || me.role === 'store_manager' || form.role === 'store_manager');
  const supOptions = data.emps.filter((e) => e.active && e.id !== form.id && ROLE_LEVEL[e.role] > ROLE_LEVEL[form.role]);
  const depts = [...new Set(data.emps.map((e) => e.department).filter(Boolean))].sort();

  const save = async (ev) => {
    ev.preventDefault(); setBusy(true); setErr(null);
    try {
      const id = await rpc('hr_save_employee', { p: { ...form, id: isNew ? null : params.id } });
      toast('Tersimpan');
      if (isNew) go(`/admin/karyawan/${id}`); else reload();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const issue = async () => {
    if (data.sec && data.sec.has_account && !confirm(`${form.name} sudah punya akun. Membuat kode baru akan mereset kata sandinya. Lanjutkan?`)) return;
    try { setCode(await rpc('hr_issue_activation', { p_emp: params.id })); reload(); } catch (e) { toast(e.message, 'bad'); }
  };
  const regen = async () => {
    if (!confirm('QR absen lama (di HP dan ID card) tidak akan berlaku lagi. Ganti QR?')) return;
    try { await rpc('hr_regenerate_qr', { p_emp: params.id }); toast('QR baru dibuat. Cetak ulang ID card.'); } catch (e) { toast(e.message, 'bad'); }
  };
  const actUrl = code && appUrl(`/aktivasi?nik=${encodeURIComponent(form.nik)}&kode=${code}`);

  return (
    <>
      <Bar title={isNew ? 'Tambah karyawan' : form.name} backTo="/admin/karyawan" />
      <div class="pad narrowform">
        <form onSubmit={save}>
          <div class="two">
            <div><label for="enik">NIK</label><input id="enik" value={form.nik} onInput={set('nik')} required pattern="[A-Za-z0-9._\-]{3,30}" title="3–30 huruf/angka, tanpa spasi" /></div>
            <div><label for="ename">Nama lengkap</label><input id="ename" value={form.name} onInput={set('name')} required /></div>
          </div>
          <div class="two">
            <div><label for="erole">Peran</label>
              <select id="erole" value={form.role} onChange={set('role')}>{roles.map((r) => <option value={r}>{ROLE_LABEL[r]}</option>)}</select></div>
            <div><label for="edept">Bagian / tim</label>
              <input id="edept" list="depts" value={form.department || ''} onInput={set('department')} placeholder="Misal: Kasir, Gudang" />
              <datalist id="depts">{depts.map((d) => <option value={d} />)}</datalist></div>
          </div>
          {form.role !== 'store_manager' && (<>
            <label for="esup">Atasan langsung (yang menyetujui pengajuannya)</label>
            <select id="esup" value={form.supervisor_id} onChange={set('supervisor_id')} required>
              <option value="">Pilih atasan…</option>
              {supOptions.map((e) => <option value={e.id}>{e.name} · {ROLE_LABEL[e.role]}{e.department ? ` · ${e.department}` : ''}</option>)}
            </select>
          </>)}
          <div class="two">
            <div><label for="eq">Jatah cuti per tahun (hari)</label><input id="eq" type="number" min="0" max="60" value={form.leave_quota} onInput={set('leave_quota')} /></div>
            {!isNew && <div><label class="check" style="margin-top:30px"><input type="checkbox" checked={form.active} onChange={set('active')} /> Masih aktif bekerja</label></div>}
          </div>
          {err && <p class="errtext">{err}</p>}
          <button class="btn" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button>
        </form>

        {!isNew && (<>
          <Card style="margin-top:16px">
            <b>Akun aplikasi</b>
            <p class="muted">{data.sec && data.sec.has_account ? 'Karyawan sudah mengaktifkan akun.' : data.sec && data.sec.activation_pending ? 'Kode aktivasi sudah dibuat, menunggu karyawan.' : 'Belum ada kode aktivasi.'}</p>
            {code ? (
              <div class="center">
                <p>Kode aktivasi untuk <b>{form.name}</b> (berlaku 7 hari):</p>
                <div class="code">{code}</div>
                <QR value={actUrl} size={200} />
                <p class="muted xs">Minta karyawan memindai QR ini dengan kamera HP, atau buka aplikasi → Aktivasi akun → isi NIK {form.nik} dan kode di atas. Kode hanya ditampilkan sekali.</p>
              </div>
            ) : <button class="btn ghost" onClick={issue}>{data.sec && data.sec.has_account ? 'Reset kata sandi (buat kode baru)' : 'Buat kode aktivasi'}</button>}
          </Card>
          <Card>
            <b>QR absen</b>
            <p class="muted">QR pribadi untuk scan di tablet pintu. Ganti bila ID card hilang atau QR dipinjamkan.</p>
            <div class="two">
              <a class="btn ghost" href={`#/admin/kartu?ids=${params.id}`}>Cetak ID card</a>
              <button class="btn ghost" onClick={regen}>Ganti QR</button>
            </div>
          </Card>
        </>)}
      </div>
    </>
  );
}

export function IdCards({ query }) {
  const ids = (query.ids || '').split(',').filter(Boolean);
  const [data, err] = useLoad(async () => {
    const [emps, sec] = await Promise.all([
      select(supabase.from('employees').select(COLS).in('id', ids)),
      rpc('hr_employee_secrets', { p_ids: ids }),
    ]);
    const s = Object.fromEntries(sec.map((x) => [x.id, x.qr_token]));
    return emps.map((e) => ({ ...e, qr: s[e.id] })).sort((a, b) => a.name.localeCompare(b.name));
  }, [query.ids]);
  return (
    <>
      <div class="noprint"><Bar title="Cetak ID card" backTo="/admin/karyawan" right={<button class="btn sm" style="width:auto;margin:0" onClick={() => print()}>Cetak</button>} /></div>
      <ErrorBox error={err} />
      {!data ? <Spinner /> : (
        <div class="cards">
          {data.map((e) => (
            <div class="idcard">
              <div class="idhead">Mitra10 Pasar Baru</div>
              <QR value={e.qr} size={150} margin={1} />
              <b>{e.name}</b>
              <div class="xs">NIK {e.nik} · {ROLE_LABEL[e.role]}</div>
              {e.department && <div class="xs">{e.department}</div>}
            </div>
          ))}
        </div>
      )}
      <p class="muted xs pad noprint">Ukuran kartu 54 × 86 mm. Gunakan kertas A4; potong sesuai garis.</p>
    </>
  );
}
