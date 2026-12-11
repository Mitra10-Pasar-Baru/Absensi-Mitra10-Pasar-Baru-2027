import { useState } from 'preact/hooks';
import { Save } from 'lucide-preact';
import { useApp } from '../../app.jsx';
import { supabase, select } from '../../lib/supabase.js';
import { refresh } from '../../lib/query.js';
import { Bar, Card, Shift, Spinner, ErrorBox, useData, toast, Page, Field } from '../../components/ui.jsx';

export default function Settings() {
  const { shifts } = useApp();
  const [vals, setVals] = useState(null);
  const [sh, setSh] = useState(null);
  const [settings, err, reload] = useData(['settings'], () => select(supabase.from('settings').select('*').order('key')), { staleTime: 0 });
  if (!settings) return <><Bar title="Pengaturan" backTo="/menu" /><Page><ErrorBox error={err} onRetry={reload} /><Spinner /></Page></>;

  const v = vals || Object.fromEntries(settings.map((x) => [x.key, x.value]));
  const s = sh || Object.values(shifts).map((x) => ({ ...x, start_time: x.start_time ? x.start_time.slice(0, 5) : '', end_time: x.end_time ? x.end_time.slice(0, 5) : '' }));

  const saveSettings = async () => {
    try {
      for (const x of settings.filter((y) => y.key !== 'schedule_upload_trial_until')) if (String(v[x.key]) !== x.value) {
        await select(supabase.from('settings').update({ value: String(v[x.key]) }).eq('key', x.key));
      }
      toast('Pengaturan disimpan'); setVals(null); reload();
    } catch (e) { toast(e.message, 'bad'); }
  };
  const saveShifts = async () => {
    try {
      for (const x of s) {
        await select(supabase.from('shifts').update({ name: x.name, start_time: x.is_work ? x.start_time || null : null, end_time: x.is_work ? x.end_time || null : null }).eq('code', x.code));
      }
      toast('Jam shift disimpan'); setSh(null); refresh('profile');
    } catch (e) { toast(e.message, 'bad'); }
  };
  const setShift = (i, k) => (e) => setSh(s.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)));

  return (
    <>
      <Bar title="Pengaturan" backTo="/menu" />
      <Page class="max-w-2xl">
        <Card>
          <b>Aturan absen & approval</b>
          <div class="grid gap-x-3 sm:grid-cols-2">
            {settings.filter((x) => x.key !== 'schedule_upload_trial_until' && !x.key.startsWith('late_alert_') && x.key !== 'daily_summary_on').map((x) => (
              <Field label={x.label || x.key} id={`s-${x.key}`}>
                <input id={`s-${x.key}`} type="number" min="0" class="input w-full" value={v[x.key]} onInput={(e) => setVals({ ...v, [x.key]: e.target.value })} />
              </Field>
            ))}
          </div>
          <button class="btn btn-primary mt-2" onClick={saveSettings}><Save size={18} /> Simpan pengaturan</button>
        </Card>
        <Card>
          <b>Peringatan karyawan belum datang</b>
          <p class="text-xs text-base-content/60">Notifikasi ke HP bila ada yang belum scan masuk setelah shift mulai. Cuti, sakit, izin yang disetujui, dan dinas luar tidak dihitung.</p>
          {[['late_alert_on', 'Aktif', 'Kirim notifikasi ke Team Leader bagian tersebut'],
            ['late_alert_mgr', 'Peringatan kedua ke Manager', 'Bila masih belum datang 60 menit setelah shift mulai'],
            ['late_alert_sm', 'Ringkasan ke Store Manager', 'Semua bagian, pukul 08.00'],
            ['daily_summary_on', 'Laporan ringkasan shift', 'Notifikasi 30 menit setelah setiap shift mulai ke TL, Manager, HR, SM']].map(([k, t, d]) => v[k] !== undefined && (
            <label class="flex cursor-pointer items-center gap-3 border-b border-base-200 py-2.5">
              <span class="flex-1"><span class="block text-sm font-semibold">{t}</span><span class="text-xs text-base-content/60">{d}</span></span>
              <input type="checkbox" class="toggle toggle-primary toggle-sm" checked={String(v[k]) === '1'} onChange={(e) => setVals({ ...v, [k]: e.currentTarget.checked ? '1' : '0' })} />
            </label>
          ))}
          {v.late_alert_minutes !== undefined && (
            <div class="mt-3">
              <div class="mb-1.5 text-sm font-semibold">Kirim setelah shift mulai</div>
              <div class="join">
                {['10', '15', '30'].map((m) => <button type="button" class={`btn join-item btn-sm ${String(v.late_alert_minutes) === m ? 'btn-primary' : ''}`} onClick={() => setVals({ ...v, late_alert_minutes: m })}>{m} mnt</button>)}
              </div>
            </div>
          )}
          <button class="btn btn-primary mt-3" onClick={saveSettings}><Save size={18} /> Simpan pengaturan</button>
        </Card>
        <Card>
          <b>Jam shift</b>
          <p class="text-xs text-base-content/60">Perubahan jam berlaku untuk perhitungan telat berikutnya, tidak mengubah absen yang sudah tercatat.</p>
          {s.map((x, i) => (
            <div class="my-1 grid grid-cols-[2.25rem_1fr_7.5rem_7.5rem] items-center gap-2">
              <Shift code={x.code} shifts={shifts} />
              <input class="input input-sm w-full" value={x.name} onInput={setShift(i, 'name')} aria-label={`Nama shift ${x.code}`} />
              {x.is_work ? (<>
                <input type="time" class="input input-sm w-full" value={x.start_time} onInput={setShift(i, 'start_time')} aria-label="Mulai" />
                <input type="time" class="input input-sm w-full" value={x.end_time} onInput={setShift(i, 'end_time')} aria-label="Selesai" />
              </>) : <span class="col-span-2 text-xs text-base-content/50">tidak bekerja</span>}
            </div>
          ))}
          <button class="btn btn-primary mt-2" onClick={saveShifts}><Save size={18} /> Simpan jam shift</button>
        </Card>
      </Page>
    </>
  );
}
