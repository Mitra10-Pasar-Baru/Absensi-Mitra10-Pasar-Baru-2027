import { useEffect, useState } from 'preact/hooks';
import { Plus, QrCode, XCircle, Send, CheckCircle2, Ban } from 'lucide-preact';
import { useApp } from '../app.jsx';
import { rpc } from '../lib/supabase.js';
import { go } from '../lib/router.js';
import { refresh } from '../lib/query.js';
import { REQ_LABEL, TIME_REQ, reqSummary, fmtDateTime, fmtDate, addDays, hhmm } from '../lib/fmt.js';
import { Bar, Card, StatusBadge, Spinner, ErrorBox, Empty, useData, toast, Row, Page, Field } from '../components/ui.jsx';
import QR from '../components/QR.jsx';

// Sama dengan needs_approval() di database: pengajuan Manager, HR, dan Store Manager langsung berlaku.
export const NEEDS_APPROVAL = ['staff', 'team_leader'];

export default function Requests() {
  const [list, err, reload] = useData(['requests', 'mine'], () => rpc('my_requests', { p_limit: 50 }));
  return (
    <>
      <Bar title="Pengajuan" />
      <Page>
        <a class="btn btn-primary w-full" href="#/pengajuan/baru"><Plus size={18} /> Pengajuan baru</a>
        <ErrorBox error={err} onRetry={reload} />
        {!list ? <Spinner /> : (
          <Card class="mt-3">
            {list.length ? list.map((r) => (
              <Row href={`#/pengajuan/${r.id}`} right={<StatusBadge status={r.status} />}>
                <div><b>{REQ_LABEL[r.type]}</b> <span class="text-xs text-base-content/50">{r.code}</span></div>
                <div class="truncate text-sm text-base-content/60">{reqSummary(r)}</div>
              </Row>
            )) : <Empty>Belum ada pengajuan.</Empty>}
          </Card>
        )}
        <p class="text-sm text-base-content/60">Perubahan jadwal bulan berjalan, cuti, sakit, izin, koreksi absen, lembur, izin pakai HP, dan dinas luar diajukan di sini lalu disetujui atasan langsung Anda dengan memindai QR pengajuan di HP Anda. Bila Team Leader berhalangan, Team Leader lain bisa mewakili, lalu tetap perlu persetujuan Manager. Pengajuan Manager dan HR langsung berlaku tanpa approval.</p>
      </Page>
    </>
  );
}

export function RequestForm({ query = {} }) {
  const { profile: p, shifts } = useApp();
  // ?type=... dari menu Sales Center (mis. Dinas Luar, Pemakaian HP) langsung memilih jenisnya
  const t0 = REQ_LABEL[query.type] ? query.type : 'tukar_jadwal';
  const tomorrow = TIME_REQ[t0] ? p.today : addDays(p.today, 1);
  const [f, setF] = useState({ type: t0, from: tomorrow, to: tomorrow, shift: '', cin: '', cout: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const auto = !NEEDS_APPROVAL.includes(p.role);
  const timed = TIME_REQ[f.type];
  const single = f.type === 'koreksi_absen' || f.type === 'lembur' || !!timed;
  const workShifts = Object.values(shifts).filter((s) => s.is_work || s.code === 'L');

  const changeType = (e) => {
    const type = e.target.value;
    const d = type === 'koreksi_absen' || type === 'sakit' || TIME_REQ[type] ? p.today : tomorrow;
    setF({ ...f, type, from: d, to: d });
  };

  const submit = async (e) => {
    e.preventDefault(); setErr(null); setBusy(true);
    try {
      const id = await rpc('submit_request', {
        p_type: f.type, p_from: f.from, p_to: single ? f.from : f.to || f.from, p_reason: f.reason,
        p_new_shift: f.type === 'tukar_jadwal' ? f.shift || null : null,
        p_in: (f.type === 'koreksi_absen' || timed) && f.cin ? f.cin : null,
        p_out: (f.type === 'koreksi_absen' || timed) && f.cout ? f.cout : null,
      });
      refresh('requests', 'home', 'schedule', 'profile');
      if (auto) { toast('Pengajuan langsung berlaku.'); go(`/pengajuan/${id}`); return; }
      toast(`Pengajuan dikirim ke ${p.supervisor ? p.supervisor.name : 'atasan'}`);
      go(`/pengajuan/${id}?qr=1`);
    } catch (e2) { setErr(e2.message); setBusy(false); }
  };

  if (!auto && !p.supervisor) {
    return (<><Bar title="Pengajuan baru" backTo="/pengajuan" /><Page><Card>Anda belum punya atasan di sistem. Hubungi HR.</Card></Page></>);
  }

  return (
    <>
      <Bar title="Pengajuan baru" backTo="/pengajuan" />
      <form class="p-4" onSubmit={submit}>
        <Field label="Jenis" id="rtype">
          <select id="rtype" class="select w-full" value={f.type} onChange={changeType}>
            {Object.entries(REQ_LABEL).map(([k, l]) => <option value={k}>{l}</option>)}
          </select>
        </Field>
        <div class="grid grid-cols-2 gap-3">
          <Field label={single ? 'Tanggal' : 'Dari tanggal'} id="rfrom">
            <input id="rfrom" type="date" class="input w-full" value={f.from} onInput={(e) => setF({ ...f, from: e.target.value, to: f.to < e.target.value ? e.target.value : f.to })} required />
          </Field>
          {!single && <Field label="Sampai" id="rto"><input id="rto" type="date" class="input w-full" value={f.to} min={f.from} onInput={set('to')} required /></Field>}
        </div>
        {f.type === 'tukar_jadwal' && (
          <Field label="Ganti menjadi" id="rshift">
            <select id="rshift" class="select w-full" value={f.shift} onChange={set('shift')} required>
              <option value="">Pilih shift…</option>
              {workShifts.map((s) => <option value={s.code}>{s.name}{s.start_time ? ` ${hhmm(s.start_time)}–${hhmm(s.end_time)}` : ''}</option>)}
            </select>
          </Field>
        )}
        {f.type === 'koreksi_absen' && (
          <div class="grid grid-cols-2 gap-3">
            <Field label="Jam masuk sebenarnya" id="rin"><input id="rin" type="time" class="input w-full" value={f.cin} onInput={set('cin')} /></Field>
            <Field label="Jam pulang sebenarnya" id="rout"><input id="rout" type="time" class="input w-full" value={f.cout} onInput={set('cout')} /></Field>
          </div>
        )}
        {timed && (<>
          <div class="grid grid-cols-2 gap-3">
            <Field label={timed[0]} id="tin"><input id="tin" type="time" class="input w-full" value={f.cin} onInput={set('cin')} required /></Field>
            <Field label={timed[1]} id="tout"><input id="tout" type="time" class="input w-full" value={f.cout} min={f.cin} onInput={set('cout')} required /></Field>
          </div>
          <p class="text-sm text-base-content/60">{f.type === 'pakai_hp'
            ? 'Izin memakai HP saat jam kerja. Petugas LP di pintu karyawan bisa melihat izin yang sudah disetujui.'
            : 'Izin keluar area kerja lalu kembali di hari yang sama. Tunjukkan nama Anda ke petugas LP di pintu; izin harus sudah disetujui atasan.'}</p>
        </>)}
        {f.type === 'cuti' && <p class="text-sm text-base-content/60">Sisa cuti Anda: {p.leave_quota - p.leave_used} hari.</p>}
        <Field label="Alasan" id="rwhy">
          <textarea id="rwhy" class="textarea w-full" rows={3} value={f.reason} onInput={set('reason')} required placeholder="Contoh: ada keperluan keluarga pagi hari" />
        </Field>
        {auto
          ? <Card class="mt-3"><span class="text-sm text-base-content/60">Sebagai {p.role_label || 'Manager/HR'}, pengajuan Anda langsung berlaku tanpa approval dan tercatat di audit log.</span></Card>
          : <Card class="mt-3"><span class="text-sm text-base-content/60">Akan dikirim ke</span><span><b>{p.supervisor.name}</b> · {p.supervisor.role_label}</span></Card>}
        {err && <div role="alert" class="alert alert-error alert-soft mb-2 text-sm">{err}</div>}
        <button class="btn btn-primary w-full" disabled={busy}>{busy ? <span class="loading loading-spinner loading-sm" /> : <Send size={18} />} Ajukan</button>
      </form>
    </>
  );
}

function RequestQR({ id, onDecided }) {
  const [qr, setQr] = useState(null);
  const [left, setLeft] = useState(0);
  const [err, setErr] = useState(null);

  useEffect(() => {
    let alive = true;
    rpc('request_qr', { p_id: Number(id) }).then((q) => alive && setQr(q), (e) => alive && setErr(e.message));
    const t = setInterval(async () => {
      // cek apakah atasan sudah memutuskan
      try { const r = await rpc('get_request', { p_id: Number(id) }); if (r.status !== 'pending') onDecided(r); } catch { /* offline */ }
    }, 4000);
    return () => { alive = false; clearInterval(t); };
  }, [id]);

  useEffect(() => {
    if (!qr) return;
    const tick = () => {
      const s = Math.max(0, Math.round((Date.parse(qr.expires) - Date.now()) / 1000));
      setLeft(s);
      if (s <= 20) rpc('request_qr', { p_id: Number(id) }).then(setQr).catch(() => {});
    };
    tick();
    const h = setInterval(tick, 1000);
    return () => clearInterval(h);
  }, [qr && qr.token]);

  if (err) return <p class="text-error">{err}</p>;
  if (!qr) return <Spinner />;
  return (
    <div class="flex flex-col items-center gap-2 text-center">
      <QR value={qr.token} size={220} />
      <p class="text-sm text-base-content/60">Tunjukkan ke atasan Anda untuk dipindai.</p>
      <span class="badge badge-ghost">Berlaku {left >= 3600 ? `${Math.floor(left / 3600)} jam ${Math.floor((left % 3600) / 60)} menit` : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}</span>
    </div>
  );
}

export function RequestDetail({ params, query }) {
  const { profile: p } = useApp();
  const [r, err, reload] = useData(['requests', 'one', params.id], () => rpc('get_request', { p_id: Number(params.id) }));
  const [showQr, setShowQr] = useState(query.qr === '1');
  const [decided, setDecided] = useState(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const req = decided || r;
  const mine = req && req.employee_id === p.id;

  const cancel = async () => {
    try { await rpc('cancel_request', { p_id: req.id }); toast('Pengajuan dibatalkan'); setShowQr(false); setConfirmCancel(false); refresh('requests', 'home'); }
    catch (e) { toast(e.message, 'bad'); }
  };

  return (
    <>
      <Bar title={req ? req.code : 'Pengajuan'} backTo="/pengajuan" />
      <Page>
        <ErrorBox error={err} onRetry={reload} />
        {!req ? <Spinner /> : (<>
          {decided && (
            <div role="alert" class={`alert mb-3 ${decided.status === 'approved' ? 'alert-success' : 'alert-error'} alert-soft`}>
              {decided.status === 'approved' ? <CheckCircle2 size={18} /> : <Ban size={18} />}
              <span><b>{decided.status === 'approved' ? 'Disetujui' : 'Ditolak'}</b> oleh {decided.decider && decided.decider.name}</span>
            </div>
          )}
          {mine && req.status === 'pending' && (
            showQr
              ? <Card><RequestQR id={req.id} onDecided={(x) => { setDecided(x); setShowQr(false); refresh('requests', 'home', 'schedule', 'profile'); }} /></Card>
              : <button class="btn btn-primary mb-3 w-full" onClick={() => setShowQr(true)}><QrCode size={18} /> {req.delegate ? 'Tampilkan QR untuk Manager' : 'Tampilkan QR untuk atasan'}</button>
          )}
          <RequestInfo r={req} />
          {mine && req.status === 'pending' && (confirmCancel ? (
            <div class="flex gap-2">
              <button class="btn flex-1" onClick={() => setConfirmCancel(false)}>Tidak jadi</button>
              <button class="btn btn-error flex-1" onClick={cancel}>Ya, batalkan</button>
            </div>
          ) : <button class="btn btn-ghost w-full text-error" onClick={() => setConfirmCancel(true)}><XCircle size={18} /> Batalkan pengajuan</button>)}
        </>)}
      </Page>
    </>
  );
}

export function RequestInfo({ r }) {
  const Label = ({ children }) => <div class="mt-2 text-xs text-base-content/60">{children}</div>;
  return (
    <>
      <Card>
        <div class="flex items-center justify-between"><span class="text-xs text-base-content/60">Pemohon</span><StatusBadge status={r.status} /></div>
        <div><b>{r.employee.name}</b> · {r.employee.role_label}{r.employee.department ? ` · ${r.employee.department}` : ''}</div>
        <Label>Jenis</Label><b>{REQ_LABEL[r.type]}</b>
        <Label>Detail</Label><b>{reqSummary(r)}</b>
        {r.status === 'pending' && r.type === 'tukar_jadwal' && r.current_shifts && r.current_shifts.length > 1 && (
          <div class="text-xs text-base-content/60">Jadwal saat ini: {r.current_shifts.map((s) => `${fmtDate(s.date)} ${s.code}`).join(', ')}</div>
        )}
        {r.type === 'cuti' && <div class="text-xs text-base-content/60">Sisa cuti pemohon: {r.leave_left} hari</div>}
        <Label>Alasan</Label><div>{r.reason}</div>
      </Card>
      <Card>
        <Row right={fmtDateTime(r.created_at)}><span class="text-sm text-base-content/60">Diajukan</span></Row>
        <Row right={r.approver ? `${r.approver.name} · ${r.approver.role_label}` : 'Tanpa approval'}><span class="text-sm text-base-content/60">Atasan</span></Row>
        {r.delegate && <Row right={<>{r.delegate.name} · {fmtDateTime(r.delegate_at)}{r.delegate_via === 'scan' ? ' (scan QR)' : ''}</>}><span class="text-sm text-base-content/60">Disetujui wakil</span></Row>}
        {r.delegate_note && <Row right={r.delegate_note}><span class="text-sm text-base-content/60">Catatan wakil</span></Row>}
        {r.status === 'pending' && r.final_approver && <Row right={`${r.final_approver.name} · ${r.final_approver.role_label}`}><span class="text-sm text-base-content/60">Menunggu</span></Row>}
        {r.decided_at && <Row right={r.decided_via === 'otomatis' ? 'Langsung berlaku' : <>{r.decider && r.decider.name} · {fmtDateTime(r.decided_at)}{r.decided_via === 'scan' ? ' (scan QR)' : r.decided_via === 'kartu' ? ' (scan ID card)' : r.decided_via === 'jarak_jauh' ? ' (jarak jauh)' : ''}</>}><span class="text-sm text-base-content/60">Diputuskan</span></Row>}
        {r.note && <Row right={r.note}><span class="text-sm text-base-content/60">Catatan</span></Row>}
      </Card>
    </>
  );
}
