import { AlarmClock, RefreshCw } from 'lucide-preact';
import { rpc } from '../lib/supabase.js';
import { REQ_LABEL } from '../lib/fmt.js';
import { Bar, Card, Avatar, Spinner, ErrorBox, Empty, useData, Page } from '../components/ui.jsx';

const STATUS = { cuti: 'cuti disetujui', sakit: 'sakit disetujui', izin: 'izin disetujui', 'dinas luar': 'dinas luar' };

/** Karyawan yang belum scan masuk di shift yang sudah mulai hari ini (dibuka dari notifikasi). */
export default function BelumDatang({ query = {} }) {
  const jam = query.jam || null;
  const [d, err, reload, , q] = useData(['belum-datang', jam], () => rpc('late_list', { p_jam: jam }), { refetchInterval: 60_000 });
  const miss = d ? d.missing : [];
  const now = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });
  const shiftTxt = miss[0] && jam ? `${miss[0].shift} ${jam.replace(':', '.')}` : jam ? `jam ${jam.replace(':', '.')}` : 'semua shift yang sudah mulai';
  return (
    <>
      <Bar title="Belum datang" backTo="#/" right={<button class="btn btn-ghost btn-sm btn-square" aria-label="Muat ulang" onClick={reload}><RefreshCw size={18} class={q && q.isFetching ? 'animate-spin' : ''} /></button>} />
      <Page>
        <ErrorBox error={err} onRetry={reload} />
        {!d ? <Spinner /> : (<>
          <div class={`mb-3 rounded-box border p-4 ${miss.length ? 'border-error/30 bg-error/5' : 'border-success/30 bg-success/5'}`}>
            <b class={`flex items-center gap-2 text-base ${miss.length ? 'text-error' : 'text-success'}`}><AlarmClock size={18} />
              {miss.length ? `${miss.length} orang belum scan masuk` : 'Semua sudah datang'}</b>
            <div class="mt-1 text-xs text-base-content/60">Shift {shiftTxt} · sekarang {now.replace(':', '.')}</div>
          </div>
          {miss.length > 0 && (
            <Card>
              {miss.map((m) => (
                <div class="flex items-start gap-3 border-b border-base-200 py-2.5 last:border-0">
                  <Avatar name={m.name} size={36} />
                  <div class="min-w-0 flex-1">
                    <b class="text-sm">{m.name}</b>
                    <div class="text-xs text-base-content/60">{m.bagian || '-'} · {m.shift} {m.start.replace(':', '.')} · telat {m.late} mnt</div>
                    <div class="text-xs text-base-content/60">{m.req_id ? `Ada pengajuan ${(REQ_LABEL[m.req_type] || m.req_type).toLowerCase()}: menunggu persetujuan` : (m.last || 'Belum pernah absen')}</div>
                    {m.req_id && <a class="btn btn-primary btn-xs mt-1.5" href={`#/approval/${m.req_id}`}>Buka pengajuan</a>}
                  </div>
                  <span class={`badge badge-sm whitespace-nowrap ${m.req_id ? 'badge-warning' : 'badge-error'} badge-soft`}>{m.req_id ? 'pengajuan menunggu' : 'belum datang'}</span>
                </div>
              ))}
            </Card>
          )}
          {(d.excluded.length > 0 || d.arrived > 0) && (
            <Card>
              <b class="text-sm">Tidak dihitung</b>
              <div class="text-xs leading-relaxed text-base-content/60">
                {d.excluded.map((x) => <div>{x.name} · {STATUS[x.status] || x.status}</div>)}
                {d.arrived > 0 && <div>{d.arrived} orang sudah datang</div>}
              </div>
            </Card>
          )}
          {!miss.length && !d.excluded.length && !d.arrived && <Empty>Belum ada shift yang mulai hari ini.</Empty>}
          <p class="text-xs text-base-content/60">Begitu karyawan scan di pintu, namanya hilang dari daftar ini.</p>
        </>)}
      </Page>
    </>
  );
}
