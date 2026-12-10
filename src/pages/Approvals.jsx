import { useState } from 'preact/hooks';
import { ScanLine, Check, X, ShieldCheck } from 'lucide-preact';
import { useApp } from '../app.jsx';
import { supabase, rpc, select } from '../lib/supabase.js';
import { go } from '../lib/router.js';
import { refresh } from '../lib/query.js';
import { REQ_LABEL, reqSummary, fmtDate, fmtDateTime } from '../lib/fmt.js';
import { Bar, Card, Spinner, ErrorBox, Empty, useData, toast, StatusBadge, Row, Page, Field } from '../components/ui.jsx';
import Scanner from '../components/Scanner.jsx';
import { RequestInfo } from './Requests.jsx';
import { TlPendingList } from './TlSchedule.jsx';

export default function Approvals() {
  const { profile } = useApp();
  const [list, err, reload] = useData(['approvals'], () => rpc('my_approvals'));
  return (
    <>
      <Bar title="Approval" />
      <Page>
        <a class="btn btn-primary btn-lg w-full" href="#/approval/scan"><ScanLine size={22} /> Scan QR pengajuan</a>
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
        <p class="text-sm text-base-content/60">Cara utama: minta pemohon menunjukkan QR pengajuan di HP-nya lalu pindai. Bila Anda sedang di luar toko, buka pengajuan dari daftar di atas. Bila Team Leader berhalangan (libur, cuti, sakit, izin, atau belum merespons 2 jam), Team Leader lain bisa menyetujui sebagai wakil, lalu pengajuan tetap perlu persetujuan Manager. Manager, HR, dan Store Manager bisa memutuskan pengajuan siapa pun.</p>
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
        <Scanner camera="environment" onScan={onScan} paused={busy} hint="Arahkan ke QR di HP pemohon" height={360} />
        {msg && <div role="alert" class="alert alert-error alert-soft mt-3">{msg}</div>}
      </Page>
    </>
  );
}

function TeamImpact({ r }) {
  const { shifts } = useApp();
  const [data] = useData(['impact', r.id], async () => {
    if (!['tukar_jadwal', 'cuti', 'izin', 'sakit'].includes(r.type)) return null;
    const emps = await select(supabase.from('employees').select('id,department').eq('active', true));
    const same = emps.filter((e) => e.department === r.employee.department && e.id !== r.employee_id).map((e) => e.id);
    if (!same.length) return null;
    const sch = await select(supabase.from('schedules').select('work_date,shift_code').in('employee_id', same)
      .gte('work_date', r.date_from).lte('work_date', r.date_to));
    const by = {};
    sch.forEach((s) => { by[s.work_date] = by[s.work_date] || {}; by[s.work_date][s.shift_code] = (by[s.work_date][s.shift_code] || 0) + 1; });
    return by;
  });
  if (!data || !Object.keys(data).length) return null;
  return (
    <Card>
      <b>Rekan {r.employee.department} lain di tanggal tersebut</b>
      {Object.entries(data).sort().slice(0, 7).map(([d, c]) => (
        <Row right={<span class="text-sm text-base-content/60">{Object.entries(c).map(([k, n]) => `${(shifts[k] && shifts[k].name) || k} ${n}`).join(' · ')}</span>}>{fmtDate(d)}</Row>
      ))}
    </Card>
  );
}

export function ApprovalDetail({ params }) {
  const [r, err, reload] = useData(['requests', 'one', params.id], () => rpc('get_request', { p_id: Number(params.id) }));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const scanToken = sessionStorage.getItem(`scan:${params.id}`);

  const decide = async (approve) => {
    setBusy(true);
    try {
      const res = await rpc('decide_request', { p_id: Number(params.id), p_approve: approve, p_note: note || null, p_scan_token: scanToken });
      sessionStorage.removeItem(`scan:${params.id}`);
      refresh('approvals', 'requests', 'schedule', 'impact');
      toast(!approve ? 'Ditolak. Pemohon akan melihat statusnya.'
        : res.status === 'pending' ? `Disetujui sebagai wakil. Menunggu ${res.final_approver ? res.final_approver.name : 'Manager'}.`
        : ['tukar_jadwal', 'cuti', 'sakit', 'izin'].includes(res.type) ? 'Disetujui. Jadwal sudah diperbarui.' : 'Disetujui.');
      go('/approval');
    } catch (e) { toast(e.message, 'bad'); setBusy(false); }
  };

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
            <div class="mt-2 grid grid-cols-2 gap-3">
              <button class="btn btn-error" disabled={busy} onClick={() => decide(false)}><X size={18} /> Tolak</button>
              <button class="btn btn-success" disabled={busy} onClick={() => decide(true)}><Check size={18} /> Setujui</button>
            </div>
          </>) : r.status === 'pending'
            ? <Card>Pengajuan ini menunggu keputusan {r.final_approver ? r.final_approver.name : r.approver ? r.approver.name : 'atasan langsung'}.</Card>
            : <Card><span>Status: <StatusBadge status={r.status} /></span></Card>}
        </>)}
      </Page>
    </>
  );
}
