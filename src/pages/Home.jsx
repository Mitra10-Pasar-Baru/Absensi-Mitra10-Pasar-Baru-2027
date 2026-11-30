import { useApp } from '../app.jsx';
import { supabase, rpc, select } from '../lib/supabase.js';
import { fmtDateLong, fmtTime, monthStart, REQ_LABEL, reqSummary } from '../lib/fmt.js';
import { Bar, Card, Pill, StatusPill, Avatar, useLoad, Spinner } from '../components/ui.jsx';

export default function Home() {
  const { profile: p, pending } = useApp();
  const [data, err, , loading] = useLoad(async () => {
    const [att, rep, reqs] = await Promise.all([
      select(supabase.from('attendance').select('*').eq('employee_id', p.id).order('work_date', { ascending: false }).limit(1)),
      rpc('report_month', { p_month: monthStart(p.today) }),
      rpc('my_requests', { p_limit: 3 }),
    ]);
    return { att: att[0], rep: rep.find((r) => r.employee_id === p.id), reqs };
  }, [p.id]);

  const sh = p.today_shift;
  const att = data && data.att;
  const open = att && att.check_in && !att.check_out;
  const today = att && att.work_date === p.today;

  return (
    <>
      <Bar title={`Halo, ${p.name.split(' ')[0]}`} right={<a href="#/menu"><Avatar name={p.name} size={34} /></a>} />
      <div class="pad">
        <Card>
          <div class="muted">{fmtDateLong(p.today)}</div>
          <div class="h3">{sh ? (sh.is_work ? `Shift ${sh.name} ${fmtTime(sh.start)}–${fmtTime(sh.end)}` : sh.name) : 'Belum ada jadwal hari ini'}</div>
          {loading ? <span class="muted">…</span> : open ? (
            <Pill kind="p-ok">Sudah masuk {fmtTime(att.check_in)}{att.late_minutes > 0 ? ` · telat ${att.late_minutes} mnt` : ''}</Pill>
          ) : today && att.check_out ? (
            <Pill kind="p-ok">Masuk {fmtTime(att.check_in)} · Pulang {fmtTime(att.check_out)}</Pill>
          ) : <Pill>Belum absen</Pill>}
          <a class="btn" href="#/qr">Tampilkan QR Saya</a>
        </Card>

        {pending > 0 && (
          <a class="card notice" href="#/approval"><b>{pending} pengajuan</b> menunggu persetujuan Anda ›</a>
        )}

        <Card>
          <b>Bulan ini</b>
          {err ? <p class="errtext">{err.message}</p> : !data ? <Spinner /> : (
            <div class="list">
              <div class="item"><span>Hadir</span><b>{data.rep ? data.rep.hadir : 0} hari</b></div>
              <div class="item"><span>Telat</span><b>{data.rep ? data.rep.telat : 0}x</b></div>
              <div class="item"><span>Tidak hadir tanpa keterangan</span><b>{data.rep ? data.rep.alpa : 0} hari</b></div>
              <div class="item"><span>Sisa cuti {new Date().getFullYear()}</span><b>{p.leave_quota - p.leave_used} hari</b></div>
            </div>
          )}
        </Card>

        <Card>
          <div class="row-between"><b>Pengajuan saya</b><a href="#/pengajuan/baru">+ Baru</a></div>
          {data && (data.reqs.length ? (
            <div class="list">
              {data.reqs.map((r) => (
                <a class="item" href={`#/pengajuan/${r.id}`}>
                  <span>{REQ_LABEL[r.type]}<br /><span class="muted">{reqSummary(r)}</span></span>
                  <StatusPill status={r.status} />
                </a>
              ))}
            </div>
          ) : <p class="muted">Belum ada pengajuan.</p>)}
        </Card>
      </div>
    </>
  );
}
