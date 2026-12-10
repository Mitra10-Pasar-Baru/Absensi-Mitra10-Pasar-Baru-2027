import { useMemo, useRef, useState } from 'preact/hooks';
import { Download, Upload, Lock, CheckCircle2, AlertTriangle, FlaskConical } from 'lucide-preact';
import { useApp } from '../app.jsx';
import { supabase, rpc, select } from '../lib/supabase.js';
import { fmtDate, fmtMonth, daysOfMonth, addDays } from '../lib/fmt.js';
import { Bar, Card, Badge, Spinner, ErrorBox, useData, Page, Shift, toast } from '../components/ui.jsx';
import { refresh } from '../lib/query.js';

// Upload jadwal lewat CSV. Dibuka H-3 s/d H+3 dari tanggal 1 untuk semua peran;
// SM/HR/Manager bisa membuka sementara untuk uji coba. Hasil upload langsung berlaku.

const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

function Timeline({ info }) {
  const days = [];
  for (let d = addDays(info.opens, -2); d <= addDays(info.closes, 1); d = addDays(d, 1)) days.push(d);
  return (
    <div class="flex gap-1">
      {days.map((d) => {
        const inWin = d >= info.opens && d <= info.closes;
        const lab = d === info.opens ? 'H-3' : d === info.month ? 'H' : d === info.closes ? 'H+3' : '';
        return (
          <div class={`flex-1 rounded-lg py-1 text-center ${inWin ? 'bg-success/15 text-success' : 'bg-base-200 text-base-content/50'} ${d === info.today ? 'ring-2 ring-primary' : ''}`}>
            <div class="h-3 text-[9px] font-bold">{lab}</div>
            <div class="text-sm font-extrabold">{Number(d.slice(8))}</div>
            <div class="text-[9px]">{fmtDate(d, { month: 'short' })}</div>
          </div>
        );
      })}
    </div>
  );
}

function csvSplit(line, sep) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === sep) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out.map((s) => s.trim());
}

// Baca CSV -> { rows: [{nik, name, days:{date:code}, errors:[], past:n}], fileErrors: [] }
function parseCsv(text, info, month, shiftCodes) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { rows: [], fileErrors: ['File kosong atau tidak ada baris karyawan.'] };
  const sep = (lines[0].match(/;/g) || []).length >= (lines[0].match(/,/g) || []).length ? ';' : ',';
  const head = csvSplit(lines[0], sep);
  const iNik = head.findIndex((h) => /^nik$/i.test(h));
  if (iNik < 0) return { rows: [], fileErrors: ['Kolom "NIK" tidak ditemukan di baris pertama. Pakai template dari tombol Download.'] };
  const days = daysOfMonth(month);
  const cols = head.map((h) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(h)) return days.includes(h) ? h : 'luar';
    if (/^\d{1,2}$/.test(h) && Number(h) >= 1 && Number(h) <= days.length) return days[Number(h) - 1];
    return null;
  });
  const fileErrors = [];
  if (cols.includes('luar')) fileErrors.push(`Ada kolom tanggal di luar ${fmtMonth(month)}; kolom itu diabaikan.`);
  if (!cols.some((c) => c && c !== 'luar')) return { rows: [], fileErrors: ['Tidak ada kolom tanggal. Pakai template dari tombol Download.'] };
  const scope = Object.fromEntries(info.employees.map((e) => [e.nik.toUpperCase(), e]));
  const seen = new Set();
  const rows = lines.slice(1).map((line) => {
    const c = csvSplit(line, sep);
    const nik = (c[iNik] || '').trim();
    const e = scope[nik.toUpperCase()];
    const r = { nik: e ? e.nik : nik, name: e ? e.name : (c[1] || '–'), dept: e && e.department, days: {}, errors: [], past: 0 };
    if (!nik) return null;
    if (!e) r.errors.push(`NIK ${nik} bukan karyawan di ${info.scope || 'lingkup Anda'}`);
    if (seen.has(nik.toUpperCase())) r.errors.push('NIK ini muncul lebih dari sekali');
    seen.add(nik.toUpperCase());
    cols.forEach((d, i) => {
      if (!d || d === 'luar') return;
      const v = (c[i] || '').trim().toUpperCase();
      if (!v) return;
      if (!shiftCodes.includes(v)) { r.errors.push(`Tgl ${Number(d.slice(8))}: kode "${c[i]}" tidak dikenal`); return; }
      if (d < info.today) { r.past++; return; }
      r.days[d] = v;
    });
    return r;
  }).filter(Boolean);
  return { rows, fileErrors };
}

export default function UploadSchedule() {
  const { profile: p, shifts } = useApp();
  const [info, err, reload] = useData(['upload-info'], () => rpc('schedule_upload_info'), { staleTime: 0 });
  const [monthPick, setMonthPick] = useState(null);
  const [parsed, setParsed] = useState(null);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [trial, setTrial] = useState(null);
  const fileRef = useRef();
  const shiftCodes = useMemo(() => Object.keys(shifts), [shifts]);

  if (!info) return <><Bar title="Upload jadwal" backTo="/menu" /><Page><ErrorBox error={err} onRetry={reload} />{!err && <Spinner />}</Page></>;
  const month = monthPick && info.months.includes(monthPick) ? monthPick : info.month;
  const closesIn = dayDiff(info.today, info.trial && !info.in_window ? info.trial_until : info.closes);
  const opensIn = dayDiff(info.today, info.opens);

  const download = async () => {
    const days = daysOfMonth(month);
    const ids = info.employees.map((e) => e.id);
    let have = [];
    try {
      have = await select(supabase.from('schedules').select('employee_id,work_date,shift_code').in('employee_id', ids)
        .gte('work_date', month).lte('work_date', days[days.length - 1]).limit(10000));
    } catch { have = []; }
    const by = {}; have.forEach((s) => { by[`${s.employee_id}|${s.work_date}`] = s.shift_code; });
    const q = (s) => (/[;",\n]/.test(s) ? `"${String(s).replace(/"/g, '""')}"` : s);
    const lines = [['NIK', 'Nama', 'Bagian', ...days].join(';')];
    info.employees.forEach((e) => lines.push([q(e.nik), q(e.name), q(e.department || ''), ...days.map((d) => by[`${e.id}|${d}`] || '')].join(';')));
    const blob = new Blob(['﻿' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `jadwal-${(info.scope || 'semua').replace(/[^\w]+/g, '-').toLowerCase()}-${month.slice(0, 7)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const onFile = async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    if (f.size > 1_000_000) { toast('File terlalu besar (maks 1 MB).', 'bad'); return; }
    setFileName(f.name); setDone(null); setShowAll(false);
    setParsed(parseCsv(await f.text(), info, month, shiftCodes));
    e.target.value = '';
  };

  const good = parsed ? parsed.rows.filter((r) => !r.errors.length) : [];
  const bad = parsed ? parsed.rows.filter((r) => r.errors.length) : [];
  const cells = good.reduce((n, r) => n + Object.keys(r.days).length, 0);
  const past = parsed ? parsed.rows.reduce((n, r) => n + r.past, 0) : 0;

  const save = async () => {
    setBusy(true);
    try {
      const res = await rpc('schedule_upload', { p_month: month, p_rows: good.map((r) => ({ nik: r.nik, days: r.days })) });
      setDone({ ...res, bad }); setParsed(null);
      refresh('schedule', 'home', 'upload-info');
      toast(`Jadwal ${res.saved} karyawan tersimpan dan langsung berlaku.`);
    } catch (e2) { toast(e2.message, 'bad'); }
    setBusy(false);
  };

  const saveTrial = async (val) => {
    setBusy(true);
    try {
      await select(supabase.from('settings').update({ value: val || '' }).eq('key', 'schedule_upload_trial_until'));
      setTrial(null); await reload(); toast(val ? `Uji coba dibuka sampai ${fmtDate(val, { day: 'numeric', month: 'long' })}` : 'Uji coba ditutup');
    } catch (e2) { toast(e2.message, 'bad'); }
    setBusy(false);
  };

  const Num = ({ n }) => <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-extrabold text-primary-content">{n}</span>;

  return (
    <>
      <Bar title="Upload jadwal" backTo="/menu" />
      <Page>
        <div class="mb-3 text-sm text-base-content/60">{info.scope ? `Lingkup: ${info.scope}` : 'Lingkup: semua karyawan'} · {info.employees.length} karyawan</div>

        {info.open ? (
          <div class="mb-3 rounded-box border border-success/40 bg-success/10 p-3">
            <div class="flex items-center justify-between gap-2">
              <b class="text-success">● Upload dibuka{info.trial && !info.in_window ? ' (uji coba)' : ''}</b>
              <Badge kind="badge-warning">{closesIn > 0 ? `sisa ${closesIn} hari` : 'hari terakhir'}</Badge>
            </div>
            <div class="mt-1 text-xs">Tutup {fmtDate(info.trial && !info.in_window ? info.trial_until : info.closes, { weekday: 'long', day: 'numeric', month: 'short' })} pukul 23.59</div>
            {info.in_window && <div class="mt-2"><Timeline info={info} /></div>}
            {info.months.length > 1 && (
              <div class="mt-2 flex items-center gap-2 text-sm">Bulan:
                {info.months.map((m) => <button class={`btn btn-xs ${m === month ? 'btn-primary' : 'btn-ghost'}`} onClick={() => { setMonthPick(m); setParsed(null); setDone(null); }}>{fmtMonth(m)}</button>)}
              </div>
            )}
          </div>
        ) : (
          <Card class="mb-3 text-center">
            <div class="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-base-200"><Lock size={26} class="text-base-content/60" /></div>
            <b class="mt-2 block text-lg">Upload belum dibuka</b>
            <div class="text-sm text-base-content/60">Jadwal {fmtMonth(info.month)} bisa diupload mulai</div>
            <div class="text-xl font-extrabold text-primary">{fmtDate(info.opens, { weekday: 'long', day: 'numeric', month: 'short' })} · 00.00</div>
            {opensIn > 0 && <Badge kind="badge-warning" class="mt-1">{opensIn} hari lagi</Badge>}
            <div class="mt-3"><Timeline info={info} /></div>
            <div class="mt-2 text-xs text-base-content/60">Tutup {fmtDate(info.closes, { weekday: 'long', day: 'numeric', month: 'short' })} pukul 23.59 (H+3 dari tanggal 1). Di luar itu, perubahan jadwal lewat pengajuan tukar shift.</div>
          </Card>
        )}

        <Card class="mb-3">
          <div class="flex items-center gap-2"><Num n={1} /><b>Download template {fmtMonth(month)}</b></div>
          <p class="ml-8 mt-1 text-xs text-base-content/60">Berisi semua karyawan di lingkup Anda (dan jadwal yang sudah ada). Isi kode shift di Excel/Google Sheets, simpan sebagai CSV.</p>
          <button class="btn btn-sm btn-outline btn-primary ml-8 mt-2" onClick={download}><Download size={16} /> Download template CSV</button>
          <div class="ml-8 mt-2 flex flex-wrap gap-1">{shiftCodes.map((c) => <span class="inline-flex items-center gap-1 text-xs"><Shift code={c} shifts={shifts} />{shifts[c].name}</span>)}</div>
        </Card>

        <Card class="mb-3">
          <div class="flex items-center gap-2"><Num n={2} /><b>Upload file CSV</b></div>
          <input ref={fileRef} type="file" accept=".csv,text/csv" class="hidden" onChange={onFile} />
          <button disabled={!info.open} onClick={() => fileRef.current && fileRef.current.click()}
            class="ml-8 mt-2 flex w-[calc(100%-2rem)] flex-col items-center rounded-xl border-2 border-dashed border-primary/40 bg-primary/5 p-4 text-primary disabled:cursor-not-allowed disabled:opacity-40">
            <Upload size={24} /><b class="text-sm">{info.open ? 'Pilih file .csv' : 'Terkunci sampai upload dibuka'}</b>
            <span class="text-xs text-base-content/60">maks 1 MB · hanya karyawan di lingkup Anda</span>
          </button>
        </Card>

        {parsed && (
          <Card class="mb-3">
            <b>Periksa: {fileName}</b>
            {parsed.fileErrors.map((m) => <div role="alert" class="alert alert-warning alert-soft mt-2 text-sm">{m}</div>)}
            <div class="mt-2 grid grid-cols-3 gap-2 text-center">
              <div class="rounded-box border border-base-300 p-2"><div class="text-2xl font-extrabold text-success">{good.length}</div><div class="text-xs text-base-content/60">baris benar</div></div>
              <div class="rounded-box border border-base-300 p-2"><div class={`text-2xl font-extrabold ${bad.length ? 'text-error' : ''}`}>{bad.length}</div><div class="text-xs text-base-content/60">perlu diperbaiki</div></div>
              <div class="rounded-box border border-base-300 p-2"><div class="text-2xl font-extrabold">{cells}</div><div class="text-xs text-base-content/60">hari terisi</div></div>
            </div>
            {past > 0 && <div class="mt-2 text-xs text-base-content/60">{past} isian untuk tanggal yang sudah lewat dilewati (absen yang sudah tercatat tidak berubah).</div>}
            {bad.length > 0 && <div role="alert" class="alert alert-error alert-soft mt-2 text-sm"><AlertTriangle size={16} /><span>Baris yang salah tidak disimpan. Perbaiki di CSV lalu upload ulang, atau simpan baris yang benar dulu.</span></div>}
            <div class="mt-2 divide-y divide-base-200">
              {[...bad, ...good].slice(0, showAll ? 999 : 8).map((r) => (
                <div class={`py-2 text-sm ${r.errors.length ? 'text-error' : ''}`}>
                  <div class="flex justify-between gap-2"><b class="truncate text-base-content">{r.name}</b><span class="text-xs text-base-content/60">{r.nik}</span></div>
                  <div class="mt-1 flex flex-wrap gap-0.5">{Object.entries(r.days).slice(0, 10).map(([, c]) => <Shift code={c} shifts={shifts} />)}{Object.keys(r.days).length > 10 && <span class="text-xs text-base-content/50">+{Object.keys(r.days).length - 10}</span>}</div>
                  {r.errors.map((m) => <div class="text-xs">{m}</div>)}
                </div>
              ))}
            </div>
            {!showAll && parsed.rows.length > 8 && <button class="btn btn-link btn-sm px-0" onClick={() => setShowAll(true)}>Lihat {parsed.rows.length - 8} karyawan lainnya</button>}
            <div class="mt-3 flex gap-2">
              <button class="btn btn-outline btn-primary flex-1" onClick={() => fileRef.current && fileRef.current.click()}>Upload ulang</button>
              <button class="btn btn-primary flex-[1.4]" disabled={busy || !good.length} onClick={save}>{busy && <span class="loading loading-spinner loading-sm" />}Simpan {good.length} karyawan</button>
            </div>
          </Card>
        )}

        {done && (
          <Card class="mb-3 text-center">
            <CheckCircle2 size={44} class="mx-auto text-success" />
            <b class="mt-1 block text-lg">Jadwal tersimpan & langsung berlaku</b>
            <div class="text-sm text-base-content/60">{done.saved} karyawan · {done.cells} hari · {fmtMonth(month)}</div>
            {(done.errors.length > 0 || done.bad.length > 0) && (
              <div class="mt-2 text-left text-sm">
                <b>Belum tersimpan:</b>
                {[...done.bad.map((r) => `${r.name} (${r.nik}): ${r.errors[0]}`), ...done.errors.map((x) => `${x.nik}: ${x.error}`)].map((m) => <div class="text-error">{m}</div>)}
                {info.open && <div class="text-xs text-base-content/60">Perbaiki lalu upload lagi sebelum upload ditutup. Upload ulang menimpa jadwal karyawan yang sama.</div>}
              </div>
            )}
            <a class="btn btn-primary mt-3 w-full" href="#/jadwal">Lihat jadwal</a>
          </Card>
        )}

        {info.can_trial && (
          <Card class="mb-3">
            <div class="flex items-center gap-2"><FlaskConical size={18} class="text-warning" /><b>Mode uji coba (Manager/HR/SM)</b></div>
            <p class="mt-1 text-xs text-base-content/60">Buka upload di luar jadwal H-3 s/d H+3, untuk semua Team Leader, sampai tanggal yang dipilih. Selama uji coba bisa memilih bulan ini atau bulan depan.</p>
            {info.trial_until && <div class="mt-1 text-sm">Aktif sampai <b>{fmtDate(info.trial_until, { weekday: 'long', day: 'numeric', month: 'long' })}</b>{!info.trial && ' (sudah lewat)'}</div>}
            <div class="mt-2 flex flex-wrap items-center gap-2">
              <input type="date" class="input input-sm" min={info.today} value={trial ?? (info.trial ? info.trial_until : addDays(info.today, 7))} onInput={(e) => setTrial(e.target.value)} aria-label="Uji coba sampai" />
              <button class="btn btn-sm btn-warning" disabled={busy} onClick={() => saveTrial(trial ?? (info.trial ? info.trial_until : addDays(info.today, 7)))}>{info.trial ? 'Ubah' : 'Buka uji coba'}</button>
              {info.trial_until && <button class="btn btn-sm btn-ghost" disabled={busy} onClick={() => saveTrial('')}>Tutup uji coba</button>}
            </div>
          </Card>
        )}
      </Page>
    </>
  );
}

// Banner pengingat di Beranda (Team Leader & admin): muncul H-7 sampai upload ditutup.
export function UploadReminder() {
  const { profile: p } = useApp();
  const [info] = useData(['upload-info'], () => rpc('schedule_upload_info').catch(() => null), { enabled: !!p.can_edit_schedule });
  if (!p.can_edit_schedule || !info) return null;
  const toOpen = dayDiff(info.today, info.opens);
  if (!info.open && toOpen > 7) return null;
  const end = info.trial && !info.in_window ? info.trial_until : info.closes;
  const left = dayDiff(info.today, end);
  return (
    <a href="#/jadwal/upload" class={`mb-3 block rounded-box border border-l-4 p-3 text-sm ${info.open ? (left <= 1 ? 'border-error/40 border-l-error bg-error/10' : 'border-success/40 border-l-success bg-success/10') : 'border-warning/50 border-l-warning bg-warning/10'}`}>
      <b class="flex items-center gap-1"><AlertTriangle size={16} /> {info.open ? (info.in_window ? `Upload jadwal ${fmtMonth(info.month)} dibuka` : 'Upload jadwal dibuka (uji coba)') : `Siapkan jadwal ${fmtMonth(info.month)}`}</b>
      <div class="mt-1">
        {info.open
          ? (left <= 0 ? <>Hari terakhir! Ditutup <b>hari ini pukul 23.59</b>.</> : left === 1 ? <>Besok hari terakhir (tutup {fmtDate(end, { day: 'numeric', month: 'short' })} 23.59).</> : <>Tutup {fmtDate(end, { day: 'numeric', month: 'short' })} pukul 23.59 · sisa {left} hari.</>)
          : <>Upload dibuka <b>{fmtDate(info.opens, { day: 'numeric', month: 'short' })} – {fmtDate(info.closes, { day: 'numeric', month: 'short' })}</b> ({toOpen} hari lagi). Di luar tanggal itu upload terkunci.</>}
      </div>
      <div class="mt-1 text-xs font-bold text-primary">{info.open ? 'Upload jadwal sekarang →' : 'Download template CSV sekarang →'}</div>
    </a>
  );
}
