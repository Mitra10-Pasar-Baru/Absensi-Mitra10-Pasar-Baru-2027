import { useState } from 'preact/hooks';
import { useApp } from '../../app.jsx';
import { supabase, select } from '../../lib/supabase.js';
import { Bar, Card, Shift, Spinner, ErrorBox, useLoad, toast } from '../../components/ui.jsx';

export default function Settings() {
  const { shifts, reloadProfile } = useApp();
  const [vals, setVals] = useState({});
  const [sh, setSh] = useState(null);
  const [settings, err, reload] = useLoad(async () => {
    const s = await select(supabase.from('settings').select('*').order('key'));
    setVals(Object.fromEntries(s.map((x) => [x.key, x.value])));
    setSh(Object.values(shifts).map((x) => ({ ...x, start_time: x.start_time ? x.start_time.slice(0, 5) : '', end_time: x.end_time ? x.end_time.slice(0, 5) : '' })));
    return s;
  });

  const saveSettings = async () => {
    try {
      for (const s of settings) if (String(vals[s.key]) !== s.value) {
        await select(supabase.from('settings').update({ value: String(vals[s.key]) }).eq('key', s.key));
      }
      toast('Pengaturan disimpan'); reload();
    } catch (e) { toast(e.message, 'bad'); }
  };
  const saveShifts = async () => {
    try {
      for (const s of sh) {
        await select(supabase.from('shifts').update({ name: s.name, start_time: s.is_work ? s.start_time || null : null, end_time: s.is_work ? s.end_time || null : null }).eq('code', s.code));
      }
      toast('Jam shift disimpan'); await reloadProfile();
    } catch (e) { toast(e.message, 'bad'); }
  };
  const setShift = (i, k) => (e) => setSh(sh.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)));

  return (
    <>
      <Bar title="Pengaturan" backTo="/menu" />
      <div class="pad narrowform">
        <ErrorBox error={err} onRetry={reload} />
        {!settings || !sh ? <Spinner /> : (<>
          <Card>
            <b>Aturan absen & approval</b>
            {settings.map((s) => (
              <div><label for={`s-${s.key}`}>{s.label || s.key}</label>
                <input id={`s-${s.key}`} type="number" min="0" value={vals[s.key]} onInput={(e) => setVals({ ...vals, [s.key]: e.target.value })} /></div>
            ))}
            <button class="btn" onClick={saveSettings}>Simpan pengaturan</button>
          </Card>
          <Card>
            <b>Jam shift</b>
            <p class="muted xs">Perubahan jam berlaku untuk perhitungan telat berikutnya, tidak mengubah absen yang sudah tercatat.</p>
            {sh.map((s, i) => (
              <div class="shiftrow">
                <Shift code={s.code} shifts={shifts} />
                <input value={s.name} onInput={setShift(i, 'name')} aria-label={`Nama shift ${s.code}`} />
                {s.is_work ? (<>
                  <input type="time" value={s.start_time} onInput={setShift(i, 'start_time')} aria-label="Mulai" />
                  <input type="time" value={s.end_time} onInput={setShift(i, 'end_time')} aria-label="Selesai" />
                </>) : <span class="muted xs">tidak bekerja</span>}
              </div>
            ))}
            <button class="btn" onClick={saveShifts}>Simpan jam shift</button>
          </Card>
        </>)}
      </div>
    </>
  );
}
