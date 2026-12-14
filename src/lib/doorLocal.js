// Keputusan scan instan di tablet LP-PK dari data hari ini (lp_snapshot).
// Aturannya sama dengan lp_scan_at() di database; server tetap penentu akhir
// saat scan terkirim dari antrian.

const MIN = 60_000;
const HOUR16 = 16 * 60 * MIN;
const ms = (t) => (t ? Date.parse(t) : null);
const mins = (a, b) => Math.floor((b - a) / MIN);
// jam "HH:MM:SS" -> menit sejak tengah malam
const hm = (s) => { if (!s) return null; const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
// menit sejak tengah malam waktu WIB untuk sebuah timestamp
const wibMin = (t) => { const d = new Date(t + 7 * 3600_000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };

// Bangun keadaan lokal dari snapshot: indeks hash QR -> karyawan.
export function buildState(snap) {
  const byHash = {};
  for (const e of (snap && snap.employees) || []) {
    byHash[e.h] = {
      ...e,
      att: e.att ? { ...e.att, in: ms(e.att.in), out: ms(e.att.out) } : null,
      open: Object.fromEntries(Object.entries(e.open || {}).map(([k, v]) => [k, { out_at: ms(v.out_at), req: v.req }])),
      last: Object.fromEntries(Object.entries(e.last || {}).map(([k, v]) => [k, ms(v)])),
    };
    if (e.hn) byHash[e.hn] = byHash[e.h]; // QR berisi NIK
    if (e.hc) byHash[e.hc] = byHash[e.h]; // kode kartu (ID card yang isinya bukan NIK)
  }
  return { byHash, grace: Number(snap && snap.grace) || 5, dup: Number(snap && snap.dup) || 2, brk: Number(snap && snap.break) || 60 };
}

export async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text).trim()));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Terapkan satu scan ke keadaan lokal dan kembalikan hasil berbentuk sama dengan lp_scan_at.
 * e: karyawan dari state.byHash (diubah di tempat), mode: absen|istirahat|dinas_luar, at: ms epoch.
 */
export function decide(state, e, mode, at) {
  const base = {
    status: 'ok', mode, time: new Date(at).toISOString(), name: e.name, nik: e.nik, department: e.department, role_label: e.role_label,
    shift: e.shift, shift_start: e.shift_start, shift_end: e.shift_end, izin: e.izin || [], local: true,
    late_minutes: 0, early_minutes: 0, verdict: 'ok',
  };
  const last = e.last[mode];
  if (last && Math.abs(at - last) <= state.dup * MIN) return { ...base, status: 'duplikat', kind: 'duplikat' };
  e.last[mode] = at;

  if (mode === 'absen') {
    const st = ms(e.shift_start), en = ms(e.shift_end);
    const a = e.att;
    const isOpen = a && a.in && !a.out && a.in <= at && a.in > at - HOUR16;
    if (isOpen || (a && a.in)) {
      const early = en && at < en ? mins(at, en) : 0;
      a.out = Math.max(a.out || at, at);
      return { ...base, kind: 'pulang', direction: 'pulang', early_minutes: early, check_in: new Date(a.in).toISOString(), pulang_ok: e.pa, pulang_status: e.ps || null, supervisor: e.sup || null };
    }
    const late = st && mins(st, at) > state.grace ? mins(st, at) : 0;
    e.att = { in: at, out: null, late };
    return { ...base, kind: 'masuk', direction: 'masuk', late_minutes: late, check_in: new Date(at).toISOString() };
  }

  const pre = mode === 'istirahat' ? 'istirahat_' : 'dinas_';
  const o = e.open[mode];
  const checkIn = e.att && e.att.in ? new Date(e.att.in).toISOString() : null;
  if (o && o.out_at <= at && o.out_at > at - HOUR16) {
    delete e.open[mode];
    const m = mins(o.out_at, at);
    let verdict = 'ok';
    if (mode === 'istirahat') { if (m > state.brk) verdict = 'lewat_batas'; }
    else if (!o.req || o.req.status !== 'approved') verdict = 'tanpa_izin';
    else if (wibMin(at) > hm(o.req.end)) verdict = 'lewat_izin';
    return { ...base, kind: pre + 'kembali', direction: 'kembali', verdict, minutes: m, out_at: new Date(o.out_at).toISOString(), request: o.req || null, check_in: checkIn };
  }

  let req = null, verdict = 'ok';
  if (mode === 'dinas_luar') {
    const now = wibMin(at);
    const list = (e.izin || []).filter((x) => x.type === 'dinas_luar' && (x.status === 'approved' || x.status === 'pending'))
      .sort((a, b) => (a.status === 'approved' ? 0 : 1) - (b.status === 'approved' ? 0 : 1) || Math.abs(now - hm(a.start)) - Math.abs(now - hm(b.start)));
    req = list[0] || null;
    if (!req) verdict = 'tanpa_izin';
    else if (req.status === 'pending') verdict = 'menunggu_approval';
  }
  e.open[mode] = { out_at: at, req };
  return { ...base, kind: pre + 'keluar', direction: 'keluar', verdict, request: req, check_in: checkIn };
}
