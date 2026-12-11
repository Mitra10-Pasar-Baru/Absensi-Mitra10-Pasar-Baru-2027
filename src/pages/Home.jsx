import { QrCode, Bell, Plus } from 'lucide-preact';
import { useApp } from '../app.jsx';
import { supabase, rpc, select } from '../lib/supabase.js';
import { fmtDateLong, fmtTime, monthStart, REQ_LABEL, reqSummary } from '../lib/fmt.js';
import { UploadReminder } from './UploadSchedule.jsx';
import { NotifCard } from './Notif.jsx';
import { Bar, Card, Badge, StatusBadge, Avatar, useData, Spinner, Row, Page } from '../components/ui.jsx';

export default function Home() {
  const { profile: p, pending } = useApp();
  const [data, err, , loading] = useData(['home', p.id], async () => {
    const [att, rep, reqs] = await Promise.all([
      select(supabase.from('attendance').select('*').eq('employee_id', p.id).order('work_date', { ascending: false }).limit(1)),
      rpc('report_month', { p_month: monthStart(p.today) }),
      rpc('my_requests', { p_limit: 3 }),
    ]);
    return { att: att[0], rep: rep.find((r) => r.employee_id === p.id), reqs };
  });

  const sh = p.today_shift;
  const att = data && data.att;
  const open = att && att.check_in && !att.check_out;
  const today = att && att.work_date === p.today;
  const r = (data && data.rep) || {};

  return (
    <>
      <Bar title={`Halo, ${p.name.split(' ')[0]}`} right={<a href="#/menu" aria-label="Menu"><Avatar name={p.name} size={34} /></a>} />
      <Page>
        <UploadReminder />
        <NotifCard />
        <Card>
          <div class="text-sm text-base-content/60">{fmtDateLong(p.today)}</div>
          <div class="text-lg font-bold">{sh ? (sh.is_work ? `Shift ${sh.name} ${fmtTime(sh.start)}–${fmtTime(sh.end)}` : sh.name) : 'Belum ada jadwal hari ini'}</div>
          <div>
            {loading ? <span class="loading loading-dots loading-xs" /> : open ? (
              <Badge kind={att.late_minutes > 0 ? 'badge-warning' : 'badge-success'}>Sudah masuk {fmtTime(att.check_in)}{att.late_minutes > 0 ? ` · telat ${att.late_minutes} mnt` : ''}</Badge>
            ) : today && att.check_out ? (
              <Badge kind="badge-success">Masuk {fmtTime(att.check_in)} · Pulang {fmtTime(att.check_out)}</Badge>
            ) : <Badge>Belum absen</Badge>}
          </div>
          <a class="btn btn-primary btn-lg mt-2" href="#/qr"><QrCode size={22} /> Tampilkan QR Saya</a>
        </Card>

        {pending > 0 && (
          <a href="#/approval" role="alert" class="alert alert-warning alert-soft mb-3">
            <Bell size={18} /><span><b>{pending} pengajuan</b> menunggu persetujuan Anda</span>
          </a>
        )}

        <div class="stats stats-horizontal mb-3 w-full overflow-x-auto border border-base-300 bg-base-100">
          <div class="stat px-4 py-3"><div class="stat-title text-xs">Hadir</div><div class="stat-value text-2xl">{r.hadir || 0}</div><div class="stat-desc">hari bulan ini</div></div>
          <div class="stat px-4 py-3"><div class="stat-title text-xs">Telat</div><div class={`stat-value text-2xl ${r.telat ? 'text-warning' : ''}`}>{r.telat || 0}x</div><div class="stat-desc">{r.telat_menit || 0} menit</div></div>
          <div class="stat px-4 py-3"><div class="stat-title text-xs">Alpa</div><div class={`stat-value text-2xl ${r.alpa ? 'text-error' : ''}`}>{r.alpa || 0}</div><div class="stat-desc">hari</div></div>
          <div class="stat px-4 py-3"><div class="stat-title text-xs">Sisa cuti</div><div class="stat-value text-2xl">{p.leave_quota - p.leave_used}</div><div class="stat-desc">hari tahun ini</div></div>
        </div>
        {err && <p class="text-sm text-error">{err.message}</p>}

        <Card>
          <div class="flex items-center justify-between"><b>Pengajuan saya</b><a class="btn btn-ghost btn-xs text-primary" href="#/pengajuan/baru"><Plus size={14} /> Baru</a></div>
          {!data ? <Spinner /> : data.reqs.length ? data.reqs.map((q) => (
            <Row href={`#/pengajuan/${q.id}`} right={<StatusBadge status={q.status} />}>
              <div class="font-medium">{REQ_LABEL[q.type]}</div><div class="truncate text-sm text-base-content/60">{reqSummary(q)}</div>
            </Row>
          )) : <p class="text-sm text-base-content/60">Belum ada pengajuan.</p>}
        </Card>
      </Page>
    </>
  );
}
