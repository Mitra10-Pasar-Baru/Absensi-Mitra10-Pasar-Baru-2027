import { useState } from 'preact/hooks';
import { useApp } from '../app.jsx';
import { supabase, rpc, select } from '../lib/supabase.js';
import { go } from '../lib/router.js';
import { REQ_LABEL, reqSummary, fmtDate, fmtDateTime } from '../lib/fmt.js';
import { Bar, Card, Spinner, ErrorBox, Empty, useLoad, toast, StatusPill } from '../components/ui.jsx';
import Scanner from '../components/Scanner.jsx';
import { RequestInfo } from './Requests.jsx';

export default function Approvals() {
  const { setPending, profile } = useApp();
  const [list, err, reload] = useLoad(async () => { const l = await rpc('my_approvals'); setPending(l.length); return l; });
  return (
    <>
      <Bar title="Approval" />
      <div class="pad">
        <a class="btn" href="#/approval/scan">Scan QR pengajuan</a>
        <ErrorBox error={err} onRetry={reload} />
        {!list ? <Spinner /> : (
          <Card style="margin-top:12px">
            <b>Menunggu persetujuan Anda</b>
            {list.length ? (
              <div class="list">
                {list.map((r) => (
                  <a class="item" href={`#/approval/${r.id}`}>
                    <span><b>{r.employee.name}</b> <span class="muted xs">{r.employee.role_label}</span><br />
                      <span class="muted">{REQ_LABEL[r.type]} · {reqSummary(r)}</span>
                      {r.approver_id !== profile.id && r.approver && <div class="muted xs">Naik dari {r.approver.name} (belum direspons sejak {fmtDateTime(r.created_at)})</div>}
                    </span>
                    <span class="pill p-info">Buka</span>
                  </a>
                ))}
              </div>
            ) : <Empty>Tidak ada pengajuan yang menunggu.</Empty>}
          </Card>
        )}
        <p class="muted">Cara utama: minta pemohon menunjukkan QR pengajuan di HP-nya lalu pindai. Bila Anda sedang di luar toko, buka pengajuan dari daftar di atas. Pengajuan yang tidak direspons atasan langsung selama 2 hari otomatis bisa diputuskan oleh atasan berikutnya.</p>
      </div>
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
      <div class="pad">
        <Scanner camera="environment" onScan={onScan} paused={busy} hint="Arahkan ke QR di HP pemohon" />
        {msg && <Card class="badbox" style="margin-top:12px">{msg}</Card>}
      </div>
    </>
  );
}

function TeamImpact({ r }) {
  const { shifts } = useApp();
  const [data] = useLoad(async () => {
    if (!['tukar_jadwal', 'cuti', 'izin', 'sakit'].includes(r.type)) return null;
    const emps = await select(supabase.from('employees').select('id,department').eq('active', true));
    const same = emps.filter((e) => e.department === r.employee.department && e.id !== r.employee_id).map((e) => e.id);
    if (!same.length) return null;
    const sch = await select(supabase.from('schedules').select('work_date,shift_code').in('employee_id', same)
      .gte('work_date', r.date_from).lte('work_date', r.date_to));
    const by = {};
    sch.forEach((s) => { by[s.work_date] = by[s.work_date] || {}; by[s.work_date][s.shift_code] = (by[s.work_date][s.shift_code] || 0) + 1; });
    return by;
  }, [r.id]);
  if (!data || !Object.keys(data).length) return null;
  return (
    <Card>
      <b>Rekan {r.employee.department} lain di tanggal tersebut</b>
      <div class="list">
        {Object.entries(data).sort().slice(0, 7).map(([d, c]) => (
          <div class="item"><span>{fmtDate(d)}</span><span class="muted">{Object.entries(c).map(([k, n]) => `${(shifts[k] && shifts[k].name) || k} ${n}`).join(' · ')}</span></div>
        ))}
      </div>
    </Card>
  );
}

export function ApprovalDetail({ params }) {
  const { setPending, pending } = useApp();
  const [r, err, reload] = useLoad(() => rpc('get_request', { p_id: Number(params.id) }), [params.id]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const scanToken = sessionStorage.getItem(`scan:${params.id}`);

  const decide = async (approve) => {
    setBusy(true);
    try {
      const res = await rpc('decide_request', { p_id: Number(params.id), p_approve: approve, p_note: note || null, p_scan_token: scanToken });
      sessionStorage.removeItem(`scan:${params.id}`);
      setPending(Math.max(0, pending - 1));
      toast(approve ? (res.type === 'tukar_jadwal' || res.type === 'cuti' || res.type === 'sakit' || res.type === 'izin'
        ? 'Disetujui. Jadwal sudah diperbarui.' : 'Disetujui.') : 'Ditolak. Pemohon akan melihat statusnya.');
      go('/approval');
    } catch (e) { toast(e.message, 'bad'); setBusy(false); }
  };

  return (
    <>
      <Bar title={r ? r.code : 'Pengajuan'} backTo="/approval" />
      <div class="pad">
        <ErrorBox error={err} onRetry={reload} />
        {!r ? <Spinner /> : (<>
          {scanToken && <p class="muted">✓ Dipindai dari HP pemohon</p>}
          <RequestInfo r={r} />
          <TeamImpact r={r} />
          {r.can_decide ? (<>
            <label for="anote">Catatan (opsional)</label>
            <input id="anote" value={note} onInput={(e) => setNote(e.target.value)} placeholder="Misal: oke, jangan lupa serah terima" />
            <div class="two">
              <button class="btn bad" disabled={busy} onClick={() => decide(false)}>Tolak</button>
              <button class="btn ok" disabled={busy} onClick={() => decide(true)}>Setujui</button>
            </div>
          </>) : r.status === 'pending'
            ? <Card>Pengajuan ini menunggu keputusan {r.approver ? r.approver.name : 'atasan langsung'}.</Card>
            : <Card>Status: <StatusPill status={r.status} /></Card>}
        </>)}
      </div>
    </>
  );
}
