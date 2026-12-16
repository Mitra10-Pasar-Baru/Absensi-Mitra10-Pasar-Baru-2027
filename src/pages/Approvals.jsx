import { useState } from 'preact/hooks';
import { ScanLine, Check, X, ShieldCheck, IdCard, CheckCircle2 } from 'lucide-preact';
import { useApp } from '../app.jsx';
import { supabase, rpc, select } from '../lib/supabase.js';
import { go } from '../lib/router.js';
import { refresh } from '../lib/query.js';
import { REQ_LABEL, reqSummary, fmtDate, fmtDateTime } from '../lib/fmt.js';
import { Bar, Card, Spinner, ErrorBox, Empty, useData, toast, StatusBadge, Row, Page, Field, useJarakJauh } from '../components/ui.jsx';
import Scanner from '../components/Scanner.jsx';
import { RequestInfo } from './Requests.jsx';
import { TlPendingList } from './TlSchedule.jsx';
import { PwResetList } from './PwReset.jsx';

export default function Approvals() {
  const { profile } = useApp();
  const [list, err, reload] = useData(['approvals'], () => rpc('my_approvals'));
  const [nreg] = useData(['reg-count'], () => rpc('reg_pending_count'), { refetchInterval: 60_000 });
  return (
    <>
      <Bar title="Approval" />
      <Page>
        <a class="btn btn-primary btn-lg w-full" href="#/approval/scan"><ScanLine size={22} /> Scan QR pengajuan</a>
        {nreg > 0 && <a class="alert alert-warning alert-soft mt-3 flex text-sm" href="#/pendaftaran"><b>{nreg} pendaftaran karyawan baru</b> menunggu verifikasi · Buka</a>}
        <ErrorBox error={err} onRetry={reload} />
        {!list ? <Spinner /> : (
          <Card class="mt-3">
            <b>Menunggu persetujuan Anda</b>
            {list.length ? list.map((r) => (
              <Row href={`#/approval/${r.id}`} right={<span class="badge badge-soft badge-primary">Buka</span>}>
                <div><b>{r.employee.name}</b> <span class="text-xs text-base-content/50">{r.employee.role_label}</span></div>
                <div class="truncate text-sm text-base-content/60">{REQ_LABEL[r.type]} · {reqSummary(r)}</div>
                {r.delegate
                  ? <div class="text-xs text-info">Sudah disetujui wakil {r.delegate.name}, perlu persetujuan akhir Anda</div>
                  : r.decide_as === 'wakil'
                    ? <div class="text-xs text-warning">Mewakili {r.approver && r.approver.name} yang sedang berhalangan</div>
                    : r.approver_id !== profile.id && r.approver && <div class="text-xs text-warning">{r.approver.name} berhalangan (diajukan {fmtDateTime(r.created_at)})</div>}
              </Row>
            )) : <Empty>Tidak ada pengajuan yang menunggu.</Empty>}
          </Card>
        )}
        <TlPendingList />
        <div class="mt-3"><PwResetList /></div>
        <p class="text-sm text-base-content/60">Buka pengajuan dari daftar di atas atau pindai QR pengajuan di HP pemohon. Setujui wajib dikonfirmasi dengan scan ID card Anda sendiri (jarak jauh hanya untuk HR saat jadwal BTG/Libur/Cuti dan Store Manager saat Libur/Cuti). Bila Team Leader berhalangan (libur, cuti, sakit, izin, atau belum merespons 2 jam), Team Leader lain bisa menyetujui sebagai wakil, lalu pengajuan tetap perlu persetujuan Manager. Manager, HR, dan Store Manager bisa memutuskan pengajuan siapa pun.</p>
      </Page>
    </>
  );
}

export function ApprovalScan() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const onScan = async (text) => {
    if (busy) return;
    if (!/^REQ-/.test(text)) { setMsg('Ini bukan QR pengajuan. Pindai QR yang tampil di HP pemohon.'); return; }
    setBusy(true); setMsg(null);
    try {
      const r = await rpc('request_by_qr', { p_token: text });
      sessionStorage.setItem(`scan:${r.id}`, r.scan_token);
      navigator.vibrate && navigator.vibrate(80);
      go(`/approval/${r.id}`);
    } catch (e) {
      setMsg(e.message);
      setTimeout(() => setBusy(false), 2500);
    }
  };

  return (
    <>
      <Bar title="Scan QR pengajuan" backTo="/approval" />
      <Page>
        <Scanner camera="user" demo="requests" onScan={onScan} paused={busy} hint="Arahkan ke QR di HP pemohon" height={360} />
        {msg && <div role="alert" class="alert alert-error alert-soft mt-3">{msg}</div>}
      </Page>
    </>
  );
}

function TeamImpact({ r }) {
  const { shifts } = useApp();
  const [data] = useData(['impact', r.id], async () => {
    if (!['tukar_jadwal', 'cuti', 'izin', 'sakit'].includes(r.type)) return null;
    // Rekan setara: jabatan sama dengan pemohon (Team Leader ↔ Team Leader, Staff ↔ Staff) di bagian yang sama.
    const emps = await select(supabase.from('employees').select('id,department,role').eq('active', true));
    const me = emps.find((e) => e.id === r.employee_id);
    const role = me && me.role;
    const same = emps.filter((e) => e.department === r.employee.department && e.id !== r.employee_id
      && (!role || e.role === role)).map((e) => e.id);
    if (!same.length) return { by: {}, n: 0 };
    const sch = await select(supabase.from('schedules').select('work_date,shift_code').in('employee_id', same)
      .gte('work_date', r.date_from).lte('work_date', r.date_to));
    const by = {};
    sch.forEach((s) => { by[s.work_date] = by[s.work_date] || {}; by[s.work_date][s.shift_code] = (by[s.work_date][s.shift_code] || 0) + 1; });
    return { by, n: same.length };
  });
  if (!data) return null;
  const rekan = `${r.employee.role_label || ''} ${r.employee.department || ''}`.replace(/\s+/g, ' ').trim();
  return (
    <Card>
      <b>Rekan {rekan} lain di tanggal tersebut</b>
      {!data.n && <div class="mt-1 text-sm text-base-content/60">Tidak ada {rekan} lain.</div>}
      {data.n > 0 && !Object.keys(data.by).length && <div class="mt-1 text-sm text-base-content/60">Jadwal {data.n} {rekan} lain belum ada.</div>}
      {Object.entries(data.by).sort().slice(0, 7).map(([d, c]) => (
        <Row right={<span class="text-sm text-base-content/60">{Object.entries(c).map(([k, n]) => `${(shifts[k] && shifts[k].name) || k} ${n}`).join(' · ')}</span>}>{fmtDate(d)}</Row>
      ))}
    </Card>
  );
}

export function ApprovalDetail({ params }) {
  const { profile: p } = useApp();
  const [r, err, reload] = useData(['requests', 'one', params.id], () => rpc('get_request', { p_id: Number(params.id) }));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [cardMsg, setCardMsg] = useState(null);
  const [done, setDone] = useState(null);
  const scanToken = sessionStorage.getItem(`scan:${params.id}`);
  const remoteOk = useJarakJauh(p.role);

  const decide = async (approve, card = null) => {
    setBusy(true);
    try {
      const res = await rpc('decide_request', { p_id: Number(params.id), p_approve: approve, p_note: note || null, p_scan_token: scanToken, p_card: card });
      sessionStorage.removeItem(`scan:${params.id}`);
      refresh('approvals', 'requests', 'schedule', 'impact');
      if (approve && res.status !== 'pending') { setScanning(false); setDone(res); setBusy(false); return; }
      toast(!approve ? 'Ditolak. Pemohon akan melihat statusnya.'
        : `Disetujui sebagai wakil. Menunggu ${res.final_approver ? res.final_approver.name : 'Manager'}.`);
      go('/approval');
    } catch (e) { toast(e.message, 'bad'); setBusy(false); }
  };
  const onCard = async (text) => {
    if (busy) return;
    setBusy(true); setCardMsg(null);
    try {
      const c = await rpc('check_my_card', { p_token: text });
      if (!c.ok) {
        setCardMsg(c.owner ? `Bukan ID card Anda. QR ini milik ${c.owner}. Pindai ID card atas nama ${p.name}.` : 'QR tidak dikenal. Pindai QR di ID card atas nama Anda.');
        navigator.vibrate && navigator.vibrate([60, 60, 60]);
        setTimeout(() => setBusy(false), 2000); return;
      }
      navigator.vibrate && navigator.vibrate(80);
      setBusy(false); await decide(true, text);
    } catch (e) { setCardMsg(e.message); setTimeout(() => setBusy(false), 2000); }
  };
  const approve = () => (r.decide_as === 'wakil' ? decide(true) : (setCardMsg(null), setScanning(true)));

  if (done) return (
    <>
      <Bar title={done.code} backTo="/approval" />
      <Page class="text-center">
        <CheckCircle2 size={72} class="mx-auto mt-6 text-success" />
        <h2 class="mt-2 text-xl font-extrabold text-success">Pengajuan disetujui</h2>
        <p class="text-sm text-base-content/60">{done.employee && done.employee.name} · {REQ_LABEL[done.type]} · {reqSummary(done)}</p>
        <Card class="mt-4 text-left text-sm text-base-content/70">
          Disetujui <b class="text-base-content">{p.name}</b> ({p.role_label})<br />
          {done.decided_via === 'kartu' ? 'Dikonfirmasi scan ID card' : done.decided_via === 'jarak_jauh' ? 'Disetujui jarak jauh (tanpa scan)' : 'Disetujui'} · {fmtDateTime(done.decided_at)}<br />Tercatat di log audit
        </Card>
        <a class="btn btn-primary mt-4 w-full" href="#/approval">Kembali ke daftar Approval</a>
      </Page>
    </>
  );
  if (scanning && r) return (
    <>
      <Bar title="Scan ID card Anda" />
      <Page>
        <Card class="mb-3 text-sm">Menyetujui: <b>{r.employee && r.employee.name}</b> · {REQ_LABEL[r.type]} · {reqSummary(r)}</Card>
        <Scanner camera="user" onScan={onCard} paused={busy} hint="Arahkan ke QR di ID card Anda" height={330} />
        {cardMsg && <div role="alert" class="alert alert-error alert-soft mt-3 text-sm">{cardMsg}</div>}
        <p class="mt-3 text-center text-sm text-base-content/60">Gunakan <b>ID card cetak milik Anda</b> (QR yang sama dengan absen di pintu karyawan). Persetujuan <b>belum</b> tersimpan sampai scan berhasil.</p>
        <button class="btn btn-ghost mt-2 w-full" disabled={busy} onClick={() => { setScanning(false); setCardMsg(null); }}>Batal</button>
      </Page>
    </>
  );

  return (
    <>
      <Bar title={r ? r.code : 'Pengajuan'} backTo="/approval" />
      <Page>
        <ErrorBox error={err} onRetry={reload} />
        {!r ? <Spinner /> : (<>
          {scanToken && <div class="mb-2 inline-flex items-center gap-1 text-sm text-success"><ShieldCheck size={16} /> Dipindai dari HP pemohon</div>}
          <RequestInfo r={r} />
          <TeamImpact r={r} />
          {r.can_decide ? (<>
            {r.decide_as === 'wakil' && <div role="alert" class="alert alert-warning alert-soft mb-3">Anda menyetujui sebagai wakil {r.approver && r.approver.name}. Setelah itu pengajuan tetap perlu persetujuan Manager sebelum berlaku.</div>}
            <Field label="Catatan (opsional)" id="anote">
              <input id="anote" class="input w-full" value={note} onInput={(e) => setNote(e.target.value)} placeholder="Misal: oke, jangan lupa serah terima" />
            </Field>
            {r.decide_as !== 'wakil' && <div class="mt-2 flex gap-2 rounded-xl bg-primary/10 p-2.5 text-xs text-primary"><IdCard size={16} class="shrink-0" /><span><b>Setujui perlu scan ID card Anda.</b> Setelah menekan Setujui, kamera terbuka. Pindai QR di ID card milik Anda sendiri, baru persetujuan tersimpan.</span></div>}
            <div class="mt-2 grid grid-cols-2 gap-3">
              <button class="btn btn-error" disabled={busy} onClick={() => decide(false)}><X size={18} /> Tolak</button>
              <button class="btn btn-success" disabled={busy} onClick={approve}><Check size={18} /> {r.decide_as === 'wakil' ? 'Setujui' : 'Setujui · scan ID'}</button>
            </div>
            {remoteOk && r.decide_as !== 'wakil' && (<>
              <button class="btn btn-outline btn-primary mt-2 w-full border-dashed" disabled={busy} onClick={() => decide(true)}>Setujui jarak jauh (tanpa scan)</button>
              <p class="mt-1 text-xs text-base-content/60">Khusus HR saat jadwal BTG/Libur/Cuti dan Store Manager saat Libur/Cuti. Tercatat di log audit sebagai "disetujui jarak jauh".</p>
            </>)}
          </>) : r.status === 'pending'
            ? <Card>Pengajuan ini menunggu keputusan {r.final_approver ? r.final_approver.name : r.approver ? r.approver.name : 'atasan langsung'}.</Card>
            : <Card><span>Status: <StatusBadge status={r.status} /></span></Card>}
        </>)}
      </Page>
    </>
  );
}
