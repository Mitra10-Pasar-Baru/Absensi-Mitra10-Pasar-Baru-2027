import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app.jsx';
import { rpc } from '../lib/supabase.js';
import { go } from '../lib/router.js';
import { REQ_LABEL, reqSummary, fmtDateTime, fmtDate, addDays, hhmm } from '../lib/fmt.js';
import { Bar, Card, StatusPill, Spinner, ErrorBox, Empty, useLoad, toast } from '../components/ui.jsx';
import QR from '../components/QR.jsx';

export default function Requests() {
  const [list, err, reload] = useLoad(() => rpc('my_requests', { p_limit: 50 }));
  return (
    <>
      <Bar title="Pengajuan" />
      <div class="pad">
        <a class="btn" href="#/pengajuan/baru">+ Pengajuan baru</a>
        <ErrorBox error={err} onRetry={reload} />
        {!list ? <Spinner /> : (
          <Card style="margin-top:12px">
            {list.length ? (
              <div class="list">
                {list.map((r) => (
                  <a class="item" href={`#/pengajuan/${r.id}`}>
                    <span><b>{REQ_LABEL[r.type]}</b> <span class="muted xs">{r.code}</span><br /><span class="muted">{reqSummary(r)}</span></span>
                    <StatusPill status={r.status} />
                  </a>
                ))}
              </div>
            ) : <Empty>Belum ada pengajuan.</Empty>}
          </Card>
        )}
        <p class="muted">Perubahan jadwal bulan berjalan, cuti, sakit, izin, koreksi absen, dan lembur diajukan di sini lalu disetujui atasan langsung Anda dengan memindai QR pengajuan di HP Anda.</p>
      </div>
    </>
  );
}

export function RequestForm() {
  const { profile: p, shifts } = useApp();
  const tomorrow = addDays(p.today, 1);
  const [f, setF] = useState({ type: 'tukar_jadwal', from: tomorrow, to: tomorrow, shift: '', cin: '', cout: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const single = f.type === 'koreksi_absen' || f.type === 'lembur';
  const workShifts = Object.values(shifts).filter((s) => s.is_work || s.code === 'L');

  const changeType = (e) => {
    const type = e.target.value;
    const d = type === 'koreksi_absen' || type === 'sakit' ? p.today : tomorrow;
    setF({ ...f, type, from: d, to: d });
  };

  const submit = async (e) => {
    e.preventDefault(); setErr(null); setBusy(true);
    try {
      const id = await rpc('submit_request', {
        p_type: f.type, p_from: f.from, p_to: single ? f.from : f.to || f.from, p_reason: f.reason,
        p_new_shift: f.type === 'tukar_jadwal' ? f.shift || null : null,
        p_in: f.type === 'koreksi_absen' && f.cin ? f.cin : null,
        p_out: f.type === 'koreksi_absen' && f.cout ? f.cout : null,
      });
      toast(`Pengajuan dikirim ke ${p.supervisor ? p.supervisor.name : 'atasan'}`);
      go(`/pengajuan/${id}?qr=1`);
    } catch (e2) { setErr(e2.message); setBusy(false); }
  };

  if (!p.supervisor) {
    return (<><Bar title="Pengajuan baru" backTo="/pengajuan" /><div class="pad"><Card>Anda berada di puncak rantai approval, jadi tidak ada atasan yang perlu menyetujui. Ubah jadwal Anda sendiri lewat menu Jadwal (HR).</Card></div></>);
  }

  return (
    <>
      <Bar title="Pengajuan baru" backTo="/pengajuan" />
      <form class="pad" onSubmit={submit}>
        <label for="rtype">Jenis</label>
        <select id="rtype" value={f.type} onChange={changeType}>
          {Object.entries(REQ_LABEL).map(([k, l]) => <option value={k}>{l}</option>)}
        </select>
        <div class="two">
          <div><label for="rfrom">{single ? 'Tanggal' : 'Dari tanggal'}</label>
            <input id="rfrom" type="date" value={f.from} onInput={(e) => setF({ ...f, from: e.target.value, to: f.to < e.target.value ? e.target.value : f.to })} required /></div>
          {!single && <div><label for="rto">Sampai</label><input id="rto" type="date" value={f.to} min={f.from} onInput={set('to')} required /></div>}
        </div>
        {f.type === 'tukar_jadwal' && (<>
          <label for="rshift">Ganti menjadi</label>
          <select id="rshift" value={f.shift} onChange={set('shift')} required>
            <option value="">Pilih shift…</option>
            {workShifts.map((s) => <option value={s.code}>{s.name}{s.start_time ? ` ${hhmm(s.start_time)}–${hhmm(s.end_time)}` : ''}</option>)}
          </select>
        </>)}
        {f.type === 'koreksi_absen' && (
          <div class="two">
            <div><label for="rin">Jam masuk sebenarnya</label><input id="rin" type="time" value={f.cin} onInput={set('cin')} /></div>
            <div><label for="rout">Jam pulang sebenarnya</label><input id="rout" type="time" value={f.cout} onInput={set('cout')} /></div>
          </div>
        )}
        {f.type === 'cuti' && <p class="muted">Sisa cuti Anda: {p.leave_quota - p.leave_used} hari.</p>}
        <label for="rwhy">Alasan</label>
        <textarea id="rwhy" rows={3} value={f.reason} onInput={set('reason')} required placeholder="Contoh: ada keperluan keluarga pagi hari" />
        <Card style="margin-top:12px"><span class="muted">Akan dikirim ke</span><br /><b>{p.supervisor.name}</b> · {p.supervisor.role_label}</Card>
        {err && <p class="errtext">{err}</p>}
        <button class="btn" disabled={busy}>{busy ? 'Mengirim…' : 'Ajukan'}</button>
      </form>
    </>
  );
}

function RequestQR({ id, onDecided }) {
  const [qr, setQr] = useState(null);
  const [left, setLeft] = useState(0);
  const [err, setErr] = useState(null);

  useEffect(() => {
    let alive = true, t;
    const refresh = async () => {
      try { const q = await rpc('request_qr', { p_id: Number(id) }); if (alive) { setQr(q); setErr(null); } }
      catch (e) { if (alive) setErr(e.message); }
    };
    refresh();
    t = setInterval(async () => {
      // cek apakah sudah diputuskan atasan
      try { const r = await rpc('get_request', { p_id: Number(id) }); if (r.status !== 'pending') { onDecided(r); return; } } catch { /* offline */ }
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

  if (err) return <p class="errtext">{err}</p>;
  if (!qr) return <Spinner />;
  return (
    <div class="center">
      <QR value={qr.token} size={220} />
      <p class="muted">Tunjukkan ke atasan Anda untuk dipindai.<br />QR diperbarui otomatis · {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</p>
    </div>
  );
}

export function RequestDetail({ params, query }) {
  const { profile: p } = useApp();
  const [r, err, reload] = useLoad(() => rpc('get_request', { p_id: Number(params.id) }), [params.id]);
  const [showQr, setShowQr] = useState(query.qr === '1');
  const [decided, setDecided] = useState(null);
  const req = decided || r;
  const mine = req && req.employee_id === p.id;

  const cancel = async () => {
    if (!confirm('Batalkan pengajuan ini?')) return;
    try { await rpc('cancel_request', { p_id: req.id }); toast('Pengajuan dibatalkan'); reload(); setShowQr(false); }
    catch (e) { toast(e.message, 'bad'); }
  };

  return (
    <>
      <Bar title={req ? req.code : 'Pengajuan'} backTo="/pengajuan" />
      <div class="pad">
        <ErrorBox error={err} onRetry={reload} />
        {!req ? <Spinner /> : (<>
          {decided && <Card class={decided.status === 'approved' ? 'okbox' : 'badbox'}><b>{decided.status === 'approved' ? 'Disetujui' : 'Ditolak'}</b> oleh {decided.decider && decided.decider.name}</Card>}
          {mine && req.status === 'pending' && (
            showQr
              ? <Card><RequestQR id={req.id} onDecided={(x) => { setDecided(x); setShowQr(false); }} /></Card>
              : <button class="btn" style="margin-bottom:10px" onClick={() => setShowQr(true)}>Tampilkan QR untuk atasan</button>
          )}
          <RequestInfo r={req} />
          {mine && req.status === 'pending' && <button class="btn ghost" onClick={cancel}>Batalkan pengajuan</button>}
        </>)}
      </div>
    </>
  );
}

export function RequestInfo({ r }) {
  return (
    <>
      <Card>
        <div class="row-between"><span class="muted">Pemohon</span><StatusPill status={r.status} /></div>
        <b>{r.employee.name}</b> · {r.employee.role_label}{r.employee.department ? ` · ${r.employee.department}` : ''}
        <div class="muted" style="margin-top:8px">Jenis</div><b>{REQ_LABEL[r.type]}</b>
        <div class="muted" style="margin-top:8px">Detail</div><b>{reqSummary(r)}</b>
        {r.status === 'pending' && r.type === 'tukar_jadwal' && r.current_shifts && r.current_shifts.length > 1 && (
          <div class="muted xs">Jadwal saat ini: {r.current_shifts.map((s) => `${fmtDate(s.date)} ${s.code}`).join(', ')}</div>
        )}
        {r.type === 'cuti' && <div class="muted xs">Sisa cuti pemohon: {r.leave_left} hari</div>}
        <div class="muted" style="margin-top:8px">Alasan</div>{r.reason}
      </Card>
      <Card>
        <div class="list">
          <div class="item"><span class="muted">Diajukan</span><span>{fmtDateTime(r.created_at)}</span></div>
          <div class="item"><span class="muted">Atasan</span><span>{r.approver ? `${r.approver.name} · ${r.approver.role_label}` : '–'}</span></div>
          {r.decided_at && <div class="item"><span class="muted">Diputuskan</span><span>{r.decider && r.decider.name} · {fmtDateTime(r.decided_at)}{r.decided_via === 'scan' ? ' (scan QR)' : ''}</span></div>}
          {r.note && <div class="item"><span class="muted">Catatan</span><span>{r.note}</span></div>}
        </div>
      </Card>
    </>
  );
}
