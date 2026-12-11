// Jalur cadangan lewat Google Apps Script untuk jaringan yang memblokir supabase.co (mis. WiFi kantor).
// Alamat Apps Script dibaca dari /Sales-Center/jembatan.json agar bisa diganti tanpa build ulang.
const LS = 'absensi-jalur';
let mode = 'langsung'; // 'langsung' | 'jembatan'
let bridgeUrl = null;
let ready = null;
const listeners = new Set();

export const isBridge = () => mode === 'jembatan';
export const onMode = (f) => { listeners.add(f); return () => listeners.delete(f); };
const setMode = (m) => {
  if (m === mode) return;
  mode = m;
  try { m === 'jembatan' ? localStorage.setItem(LS, String(Date.now())) : localStorage.removeItem(LS); } catch { /* */ }
  listeners.forEach((f) => f(m));
};

async function loadUrl() {
  try {
    const r = await fetch(new URL('../jembatan.json', location.href).href, { cache: 'no-store' });
    const j = await r.json();
    return j && j.url ? j.url : null;
  } catch { return null; }
}

async function probeDirect(sbUrl, key, ms = 4000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(`${sbUrl}/auth/v1/health`, { headers: { apikey: key }, signal: c.signal, cache: 'no-store' }); return r.status < 500; }
  catch { return false; } finally { clearTimeout(t); }
}

function init(sbUrl, key) {
  if (ready) return ready;
  ready = (async () => {
    const urlP = loadUrl();
    let cached = false;
    try { cached = Date.now() - Number(localStorage.getItem(LS) || 0) < 12 * 3600e3; } catch { /* */ }
    if (cached) {
      bridgeUrl = await urlP;
      if (bridgeUrl) {
        mode = 'jembatan';
        // Cek di belakang layar: bila jaringan sudah bisa langsung, kembali ke jalur langsung.
        probeDirect(sbUrl, key, 5000).then((ok) => ok && setMode('langsung'));
        return;
      }
    }
    const [ok, u] = await Promise.all([probeDirect(sbUrl, key), urlP]);
    bridgeUrl = u;
    setMode(!ok && bridgeUrl ? 'jembatan' : 'langsung');
  })();
  return ready;
}

const PASS = ['authorization', 'apikey', 'content-type', 'prefer', 'range', 'accept', 'accept-profile', 'content-profile', 'x-client-info'];

async function viaBridge(req) {
  const u = new URL(req.url);
  const h = {};
  req.headers.forEach((v, k) => { if (PASS.includes(k.toLowerCase())) h[k.toLowerCase()] = v; });
  const head = req.method === 'HEAD';
  const body = ['GET', 'HEAD'].includes(req.method) ? null : await req.text();
  const r = await fetch(bridgeUrl, {
    method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ p: u.pathname + u.search, m: head ? 'GET' : req.method, h, b: body }),
  });
  if (!r.ok) throw new TypeError(`Jembatan tidak bisa dihubungi (HTTP ${r.status})`);
  const j = await r.json();
  const status = j.status >= 200 && j.status <= 599 ? j.status : 502;
  const noBody = head || [204, 205, 304].includes(status);
  return new Response(noBody ? null : (j.body ?? ''), { status, headers: j.headers || {} });
}

// fetch pengganti untuk supabase-js.
export function makeFetch(sbUrl, key) {
  return async (input, init2) => {
    await init(sbUrl, key);
    const req = new Request(input, init2);
    if (mode === 'jembatan' && bridgeUrl) return viaBridge(req);
    try {
      return await fetch(req.clone());
    } catch (e) {
      // Jaringan memblokir supabase.co di tengah jalan (pindah ke WiFi kantor): coba lewat jembatan.
      if (!bridgeUrl) bridgeUrl = await loadUrl();
      if (bridgeUrl && !(await probeDirect(sbUrl, key, 3000))) { setMode('jembatan'); return viaBridge(req); }
      throw e;
    }
  };
}
