import { useState } from 'preact/hooks';
import { KeyRound, IdCard, CheckCircle2 } from 'lucide-preact';
import { rpc } from '../lib/supabase.js';
import { appUrl, go } from '../lib/router.js';
import { refresh } from '../lib/query.js';
import { fmtDateTime } from '../lib/fmt.js';
import { Bar, Card, Page, useData, toast, useJarakJauh } from '../components/ui.jsx';
import Scanner from '../components/Scanner.jsx';
import QR from '../components/QR.jsx';
import { useApp } from '../app.jsx';

// Daftar permintaan reset di halaman Approval (Manager on duty, HR, Store Manager).
export function PwResetList() {
  const { profile } = useApp();
  const jauhOk = useJarakJauh(profile && profile.role);
  const sm = profile && ['hr', 'store_manager'].includes(profile.role) && jauhOk;
  const [list, , reload] = useData(['pw-pending'], () => rpc('pw_reset_pending_v2'), { refetchInterval: 60_000 });
  const [busy, setBusy] = useState(false);
  if (!list || !list.length) return null;
  const reject = async (id) => {
    setBusy(true);
    try { await rpc('pw_reset_reject_v2', { p_id: id }); toast('Permintaan ditolak'); await reload(); refresh('pw-pending'); } catch (e) { toast(e.message, 'bad'); }
    setBusy(false);
  };
  return (
    <div class="mb-3 flex flex-col gap-2">
      {list.map((r) => (
        <Card class="border-l-4 border-l-warning">
          <div class="flex items-center justify-between gap-2"><b><KeyRound size={16} class="mr-1 inline" />Reset kata sandi</b><span class="badge badge-soft badge-warning text-xs">{fmtDateTime(r.created_at)}</span></div>
          <div class="mt-1 text-sm"><b>{r.name}</b> · {r.bagian || r.role_label}</div>
          <div class="text-xs text-base-content/60">NIK/Salper {r.nik} · berlaku s/d {fmtDateTime(r.expires_at)}</div>
          <div class="mt-2 flex gap-2">
            <button class="btn btn-sm btn-outline btn-error flex-1" disabled={busy} onClick={() => reject(r.id)}>Tolak</button>
            {sm
              ? <a class="btn btn-sm btn-primary flex-[2]" href={`#/reset/${r.id}?jauh=1`}><CheckCircle2 size={16} /> Setujui tanpa scan</a>
              : <a class="btn btn-sm btn-primary flex-[2]" href={`#/reset/${r.id}`}><IdCard size={16} /> Scan ID card karyawan</a>}
          </div>
          {sm && <a class="link link-primary mt-2 block text-center text-sm font-bold" href={`#/reset/${r.id}`}>atau scan ID card karyawan</a>}
        </Card>
      ))}
      <p class="px-1 text-xs text-base-content/60">Reset kata sandi: karyawan harus <b>hadir di depan Anda</b> membawa ID card. Cukup Manager on duty atau HR, tanpa persetujuan atasan langsung.{sm && <> Khusus HR (jadwal BTG/Libur/Cuti) dan Store Manager (Libur/Cuti): boleh menyetujui jarak jauh tanpa scan, tercatat di log audit sebagai "disetujui jarak jauh".</>}</p>
    </div>
  );
}

// Scan ID card karyawan yang meminta -> kode reset tampil.
export default function PwResetPage({ params, query }) {
  const { profile } = useApp();
  const bolehJauh = useJarakJauh(profile && profile.role);
  const jauh = query && query.jauh === '1' && profile && ['hr', 'store_manager'].includes(profile.role) && bolehJauh;
  const [list] = useData(['pw-pending'], () => rpc('pw_reset_pending_v2'));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [res, setRes] = useState(null);
  const r = list && list.find((x) => String(x.id) === params.id);
  const onScan = async (text) => {
    if (busy) return;
    setBusy(true); setMsg(null);
    try {
      const out = await rpc('pw_reset_resolve_v2', { p_id: Number(params.id), p_card: text });
      if (!out.ok) {
        setMsg(out.owner ? `QR ini milik ${out.owner}. Pindai ID card ${out.name}.` : `QR tidak dikenal. Pindai ID card ${out.name}.`);
        navigator.vibrate && navigator.vibrate([60, 60, 60]); setTimeout(() => setBusy(false), 2000); return;
      }
      navigator.vibrate && navigator.vibrate(80); setRes(out); refresh('pw-pending');
    } catch (e) { setMsg(e.message); setTimeout(() => setBusy(false), 2000); }
  };
  const approveRemote = async () => {
    setBusy(true); setMsg(null);
    try { const out = await rpc('pw_reset_resolve_v2', { p_id: Number(params.id), p_card: null }); setRes(out); refresh('pw-pending'); }
    catch (e) { setMsg(e.message); setBusy(false); }
  };
  if (res) {
    const url = appUrl(`/aktivasi?nik=${encodeURIComponent(res.nik)}&kode=${res.code}`);
    return (
      <>
        <Bar title="Kode reset" backTo="/approval" />
        <Page class="text-center">
          <div class="text-sm font-bold text-success"><CheckCircle2 size={16} class="mr-1 inline" />{res.remote ? 'Disetujui jarak jauh' : 'ID card cocok'} · {res.name}</div>
          <p class="mt-1 text-xs text-base-content/60">{res.remote ? 'Kirim kode ini ke' : 'Tunjukkan layar ini ke'} {res.name.split(' ')[0]}</p>
          <div class="mx-auto my-3 w-max rounded-xl bg-primary/10 px-4 py-2 font-mono text-4xl font-extrabold tracking-[0.25em]">{res.code}</div>
          <div class="flex justify-center"><QR value={url} size={190} /></div>
          <p class="mt-2 text-sm">Karyawan memindai QR ini dengan HP-nya → halaman aktivasi terbuka dengan NIK/Salper &amp; kode terisi → buat kata sandi baru.</p>
          {res.remote && (
            <a class="btn btn-success mt-3 w-full text-white" target="_blank" rel="noopener"
              href={`https://wa.me/?text=${encodeURIComponent(`Reset kata sandi Absensi PSB untuk ${res.name}.\nBuka link ini lalu buat kata sandi baru (berlaku 24 jam):\n${url}\nNIK/Salper: ${res.nik}\nKode: ${res.code}`)}`}>Kirim lewat WhatsApp</a>
          )}
          <p class="mt-1 text-xs font-bold text-warning">Berlaku 24 jam · kata sandi lama sudah tidak berlaku</p>
          <button class="btn btn-primary mt-4 w-full" onClick={() => go('/approval')}>Selesai</button>
        </Page>
      </>
    );
  }
  return (
    <>
      <Bar title={jauh ? 'Setujui reset kata sandi' : 'Scan ID card karyawan'} backTo="/approval" />
      <Page>
        {!list ? <span class="loading loading-spinner" /> : !r ? <Card>Permintaan ini sudah diproses atau kedaluwarsa.</Card> : (<>
          <Card class="mb-3 text-sm">Reset kata sandi: <b>{r.name}</b> · NIK/Salper {r.nik}</Card>
          {jauh ? (
            <Card>
              <b>Setujui tanpa scan?</b>
              <p class="mt-1 text-sm">Kata sandi lama <b>{r.name}</b> langsung tidak berlaku dan kode reset dibuat. Pastikan permintaan ini memang dari karyawan tersebut (misal sudah menelepon/chat Anda).</p>
              {msg && <div role="alert" class="alert alert-error alert-soft mt-3 text-sm">{msg}</div>}
              <button class="btn btn-primary mt-3 w-full" disabled={busy} onClick={approveRemote}>{busy ? <span class="loading loading-spinner loading-sm" /> : 'Ya, setujui'}</button>
              <a class="btn mt-2 w-full" href="#/approval">Batal</a>
            </Card>
          ) : <>
          <Scanner camera="user" onScan={onScan} paused={busy} hint={`Arahkan ke ID card ${r.name.split(' ')[0]}`} height={320} />
          {msg && <div role="alert" class="alert alert-error alert-soft mt-3 text-sm">{msg}</div>}
          <p class="mt-3 text-center text-sm text-base-content/60">Pindai <b>ID card milik {r.name}</b> (bukan ID card Anda) sebagai bukti ia hadir di depan Anda.</p>
          </>}
        </>)}
      </Page>
    </>
  );
}
