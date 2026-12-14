import { QrCode, Bell, Plus } from 'lucide-preact';
import { useApp } from '../app.jsx';
import { supabase, rpc, select } from '../lib/supabase.js';
import { fmtDateLong, fmtTime, monthStart, REQ_LABEL, reqSummary } from '../lib/fmt.js';
import { UploadReminder } from './UploadSchedule.jsx';
import { NotifCard } from './Notif.jsx';
import { Bar, Card, Badge, StatusBadge, Avatar, useData, Spinner, Row, Page } from '../components/ui.jsx';
import { BreakCard, PulangCard, BesokCard, PulangApprove, useMyDay } from './HomeExtra.jsx';

export default function Home() {
  const { profile: p, pending } = useApp();
  const [data, err, , loading] = useData(['home', p.id], async () => {
    const [att, reqs] = await Promise.all([
      select(supabase.from('attendance').select('work_date,check_in,check_out,late_minutes').eq('employee_id', p.id).order('work_date', { ascending: false }).limit(1)),
      rpc('my_requests', { p_limit: 3 }),
    ]);
    return { att: att[0], reqs };
  });
  // Rekap bulan ini hanya untuk diri sendiri (dulu menghitung seluruh toko); dimuat terpisah agar tidak menahan bagian lain.
  const [rep] = useData(['home-month', p.id, monthStart(p.today)], () => rpc('my_month', { p_month: monthStart(p.today) }), { staleTime: 120_000 });

  const [day, , reloadDay] = useMyDay(p.id);
  const approver = !p.lp_pintu && (p.role !== 'staff' || p.has_subordinates);
  const free = p.role === 'hr' || p.role === 'store_manager';
  const sh = p.today_shift;
  const att = data && data.att;
  const open = att && att.check_in && !att.check_out;
  const today = att && att.work_date === p.today;
  const r = rep || {};
  const N = (v) => (rep ? v || 0 : <span class="loading loading-dots loading-xs" />);

  return (
    <>
      <Bar title={`Halo, ${p.name.split(' ')[0]}`} right={<a href="#/menu" aria-label="Menu"><Avatar name={p.name} size={34} /></a>} />
      <Page>
        <UploadReminder />
        <NotifCard />
        {approver && <PulangApprove free={free} />}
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

        {day && open && <BreakCard b={day.break} />}
        {day && <PulangCard p={day.pulang} onChange={reloadDay} />}

        {pending > 0 && (
          <a href="#/approval" role="alert" class="alert alert-warning alert-soft mb-3">
            <Bell size={18} /><span><b>{pending} pengajuan</b> menunggu persetujuan Anda</span>
          </a>
        )}

        <div class="mb-3 grid grid-cols-4 divide-x divide-base-300 rounded-box border border-base-300 bg-base-100">
          <div class="px-2 py-2.5"><div class="text-xs text-base-content/60">Hadir</div><div class="text-2xl font-extrabold">{N(r.hadir)}</div><div class="text-[11px] leading-tight text-base-content/60">hari bulan ini</div></div>
          <div class="px-2 py-2.5"><div class="text-xs text-base-content/60">Telat</div><div class={`text-2xl font-extrabold ${r.telat ? 'text-warning' : ''}`}>{N(r.telat)}{rep ? 'x' : ''}</div><div class="text-[11px] leading-tight text-base-content/60">{rep ? `${r.telat_menit || 0} menit` : '\u00a0'}</div></div>
          <div class="px-2 py-2.5"><div class="text-xs text-base-content/60">Alpa</div><div class={`text-2xl font-extrabold ${r.alpa ? 'text-error' : ''}`}>{N(r.alpa)}</div><div class="text-[11px] leading-tight text-base-content/60">hari</div></div>
          <div class="px-2 py-2.5"><div class="text-xs text-base-content/60">Sisa cuti</div><div class="text-2xl font-extrabold">{p.leave_quota - p.leave_used}</div><div class="text-[11px] leading-tight text-base-content/60">hari tahun ini</div></div>
        </div>
        {err && <p class="text-sm text-error">{err.message}</p>}

        {day && <BesokCard b={day.besok} />}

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
