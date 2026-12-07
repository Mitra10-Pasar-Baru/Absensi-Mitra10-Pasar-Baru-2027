// MODE DEMO SAJA: "Supabase" tiruan yang berjalan seluruhnya di browser.
// Database PostgreSQL asli (PGlite, WebAssembly) memuat migrasi yang sama dengan produksi,
// jadi aturan akses, scan, dan approval berjalan persis seperti di server.
// Permintaan supabase-js (REST + Auth) dibelokkan ke sini lewat opsi `global.fetch`.
import { PGlite } from '@electric-sql/pglite';
import stubSql from '../../dev/supabase-stub.sql?raw';
// Semua migrasi dijalankan berurutan (0001, 0002, ...), sama seperti di Supabase.
const migrations = Object.entries(import.meta.glob('../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }))
  .sort(([a], [b]) => a.localeCompare(b)).map(([, sql]) => sql);
import seedSql from '../../dev/seed-demo.sql?raw';
import extraSql from './seed-extra.sql?raw';
import tokoSql from './seed-mitra10.sql?raw';
import tokoExtraSql from './seed-toko-extra.sql?raw';
import publikSql from './seed-publik.sql?raw';
// Build publik (situs Sales Center): hanya data karangan, NIK contoh menggantikan NIK asli.
const PUBLIK = import.meta.env.VITE_DEMO_PUBLIK === '1';
import publikExtraSql from './seed-extra-publik.sql?raw';
// Data karyawan asli (dibuat dev/demo-dari-form.py, tidak disimpan di git). Bila ada, menggantikan data contoh.
const realData = Object.entries(import.meta.glob('./data/*.sql', { query: '?raw', import: 'default', eager: true }))
  .sort(([a], [b]) => a.localeCompare(b)).map(([, sql]) => sql);
const seeds = PUBLIK ? [seedSql, publikSql, publikExtraSql]
  : realData.length ? [...realData, tokoExtraSql] : [seedSql, tokoSql, extraSql];

const DB_NAME = PUBLIK ? 'absensi-publik-v1' : 'absensi-demo-v3';
// pgcrypto diganti fungsi setara agar tidak perlu memuat ekstensi tambahan di browser.
const PGCRYPTO_SHIM = `
create schema if not exists extensions;
create or replace function extensions.gen_random_bytes(n int) returns bytea language sql volatile as
  $$ select decode(string_agg(lpad(to_hex(floor(random() * 256)::int), 2, '0'), ''), 'hex') from generate_series(1, n) $$;
create or replace function extensions.digest(t text, alg text) returns bytea language sql immutable as
  $$ select sha256(convert_to(t, 'UTF8')) $$;
grant execute on all functions in schema extensions to public;`;
const prep = (s) => s.replace(/^\\.*$/gm, '').replace(/create extension if not exists pgcrypto with schema extensions;/g, () => PGCRYPTO_SHIM);

// Berkas sistem Postgres (pglite.data) dikemas sebagai modul JS ber-gzip saat build demo
// (lihat vite.config.js), karena hosting pratinjau hanya menyajikan jenis berkas tertentu.
async function fsBundle() {
  try {
    const m = await import(/* @vite-ignore */ new URL('pglite-' + 'fs.js', import.meta.url).href);
    const bin = Uint8Array.from(atob(m.default), (c) => c.charCodeAt(0));
    return await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).blob();
  } catch {
    return undefined; // mode dev: PGlite mengambil pglite.data sendiri
  }
}

async function create() {
  let db;
  const bundle = fsBundle();
  try {
    db = await PGlite.create(`idb://${DB_NAME}`, { fsBundle: await bundle });
  } catch {
    db = await PGlite.create({ fsBundle: await bundle }); // tanpa IndexedDB: data hilang saat halaman dimuat ulang
  }
  const has = await db.query("select to_regclass('public.employees') is not null as ok");
  if (!has.rows[0].ok) {
    for (const sql of [stubSql, ...migrations, ...seeds]) await db.exec(prep(sql));
  }
  return db;
}
let dbP;
export const getDb = () => (dbP ||= create());

export async function resetDemo() {
  try { localStorage.removeItem('absensi-auth'); localStorage.removeItem('kioskToken'); } catch { /* ignore */ }
  try { const db = await dbP; if (db) await db.close(); } catch { /* ignore */ }
  await new Promise((r) => { try { const q = indexedDB.deleteDatabase(`/pglite/${DB_NAME}`); q.onsuccess = q.onerror = q.onblocked = () => r(); } catch { r(); } });
  location.hash = '#/';
  location.reload();
}

// ---- Token "JWT" tiruan (tidak ditandatangani; cukup untuk supabase-js) ----
const b64 = (o) => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))));
const token = (p) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64(p)}.demo`;
const claimsOf = (t) => { try { return unb64((t || '').split('.')[1]); } catch { return null; } };

// ---- Pengganti PostgREST minimal (sama dengan dev/mock-supabase.mjs) ----
const lit = (v) => v === null || v === undefined ? 'NULL'
  : Array.isArray(v) && !v.some((x) => x && typeof x === 'object') ? `'{${v.map((x) => String(x).replace(/[{}",\\]/g, '')).join(',')}}'`
  : typeof v === 'object' ? `'${JSON.stringify(v).replace(/'/g, "''")}'` : `'${String(v).replace(/'/g, "''")}'`;
const ident = (x) => { if (!/^[a-z_][a-z0-9_]*$/.test(x)) throw new Error('bad identifier ' + x); return x; };
const OPS = { eq: '=', gte: '>=', lte: '<=', gt: '>', lt: '<', neq: '<>' };

// Satu antrean agar transaksi tidak saling tumpang tindih.
let lock = Promise.resolve();
const serial = (fn) => { const p = lock.then(fn, fn); lock = p.catch(() => {}); return p; };

const runAs = (claims, query) => serial(() => runAsNow(claims, query));
async function runAsNow(claims, query) {
  const db = await getDb();
  const role = claims && claims.sub ? 'authenticated' : 'anon';
  const pre = `begin; select set_config('role', ${lit(role)}, true), set_config('request.jwt.claims', ${lit(claims || {})}, true), set_config('request.jwt.claim.sub', ${lit((claims && claims.sub) || '')}, true);`;
  try {
    const res = await db.exec(`${pre}\n${query};\ncommit;`);
    const r = res[res.length - 2];
    return r && r.rows[0] ? Object.values(r.rows[0])[0] : undefined;
  } catch (e) {
    try { await db.exec('rollback'); } catch { /* ignore */ }
    throw e;
  }
}
function where(params) {
  const w = [];
  for (const [k, v] of params) {
    if (['select', 'order', 'limit', 'offset', 'columns'].includes(k)) continue;
    const i = v.indexOf('.'); const op = v.slice(0, i), val = v.slice(i + 1);
    if (op === 'in') w.push(`${ident(k)} in (${val.replace(/^[(]|[)]$/g, '').split(',').map((x) => lit(x.replace(/^"|"$/g, ''))).join(',')})`);
    else if (op === 'is') w.push(`${ident(k)} is ${val === 'null' ? 'null' : val === 'true' ? 'true' : 'false'}`);
    else if (OPS[op]) w.push(`${ident(k)} ${OPS[op]} ${lit(val)}`);
    else throw new Error('unsupported filter ' + op);
  }
  return w.length ? ' where ' + w.join(' and ') : '';
}
async function rest(method, url, body, claims) {
  const path = url.pathname.replace(/^.*\/rest\/v1\//, '');
  const P = url.searchParams;
  if (path.startsWith('rpc/')) {
    const fn = ident(path.slice(4));
    const meta = await runAs(null, `select to_jsonb(array[proretset::text, prorettype::regtype::text]) from pg_proc where proname = ${lit(fn)} and pronamespace = 'public'::regnamespace limit 1`);
    if (!meta) throw new Error(`Fungsi ${fn} tidak ada`);
    const args = Object.entries(body || {}).map(([k, v]) => `${ident(k)} => ${lit(v)}`).join(', ');
    if (meta[0] === 'true') return runAs(claims, `select coalesce(jsonb_agg(to_jsonb(r)), '[]') from public.${fn}(${args}) r`);
    if (meta[1] === 'void') { await runAs(claims, `select to_jsonb(public.${fn}(${args})::text)`); return null; }
    return runAs(claims, `select coalesce(to_jsonb(public.${fn}(${args})), 'null'::jsonb)`);
  }
  const table = ident(path);
  if (method === 'GET') {
    const cols = (P.get('select') || '*').split(',').map((c) => (c === '*' ? '*' : ident(c))).join(', ');
    const order = P.get('order') ? ' order by ' + P.get('order').split(',').map((o) => { const [c, d] = o.split('.'); return `${ident(c)} ${d === 'desc' ? 'desc' : 'asc'}`; }).join(', ') : '';
    const limit = P.get('limit') ? ` limit ${Number(P.get('limit'))}` : '';
    return runAs(claims, `select coalesce(jsonb_agg(t), '[]') from (select ${cols} from public.${table}${where(P)}${order}${limit}) t`);
  }
  if (method === 'PATCH') {
    const sets = Object.entries(body).map(([k, v]) => `${ident(k)} = ${lit(v)}`).join(', ');
    await runAs(claims, `with u as (update public.${table} set ${sets}${where(P)} returning 1) select null from u limit 0`);
    return undefined;
  }
  throw new Error('unsupported ' + method);
}

// ---- Auth tiruan ----
const session = (u) => {
  const exp = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
  const user = { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  const claims = { sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', exp };
  return { access_token: token(claims), token_type: 'bearer', expires_in: exp - Math.floor(Date.now() / 1000), expires_at: exp, refresh_token: token({ ...claims, typ: 'refresh' }), user };
};
async function findUser(email) {
  const db = await getDb();
  const r = await serial(() => db.query('select id, encrypted_password as pw from auth.users where email = $1', [email]));
  return r.rows[0] ? { ...r.rows[0], email } : null;
}
async function auth(path, url, body, authz) {
  if (path === '/signup') {
    if (await findUser(body.email)) return [422, { code: 422, msg: 'User already registered', error_code: 'user_already_exists' }];
    if ((body.password || '').length < 6) return [422, { code: 422, msg: 'Password should be at least 6 characters.', error_code: 'weak_password' }];
    const db = await getDb();
    const r = await serial(() => db.query('insert into auth.users(email, encrypted_password) values ($1, $2) returning id', [body.email, body.password]));
    return [200, session({ id: r.rows[0].id, email: body.email })];
  }
  if (path === '/token') {
    if (url.searchParams.get('grant_type') === 'password') {
      const u = await findUser(body.email);
      if (!u || u.pw !== body.password) return [400, { error: 'invalid_grant', error_description: 'Invalid login credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' }];
      return [200, session(u)];
    }
    const r = claimsOf(body.refresh_token);
    if (!r || !r.sub) return [400, { error: 'invalid_grant', msg: 'Invalid Refresh Token', error_code: 'refresh_token_not_found' }];
    return [200, session({ id: r.sub, email: r.email })];
  }
  if (path === '/user') {
    const t = claimsOf(authz);
    if (!t || !t.sub) return [401, { msg: 'invalid', error_code: 'bad_jwt' }];
    return [200, { id: t.sub, email: t.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} }];
  }
  if (path === '/logout') return [204];
  return [404, { msg: 'not found' }];
}

const json = (code, body) => new Response(body === undefined || code === 204 ? null : JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } });

export async function demoFetch(input, init = {}) {
  const req = input instanceof Request ? input : null;
  const url = new URL(req ? req.url : String(input));
  const method = (init.method || (req && req.method) || 'GET').toUpperCase();
  const headers = new Headers(init.headers || (req && req.headers) || {});
  let raw = init.body;
  if (raw === undefined && req) raw = await req.text();
  const body = raw ? JSON.parse(raw) : {};
  const authz = (headers.get('authorization') || '').replace(/^Bearer /, '');
  await new Promise((r) => setTimeout(r, 60)); // sedikit jeda agar terasa seperti jaringan
  if (url.pathname.includes('/auth/v1')) {
    const [code, out] = await auth(url.pathname.replace(/^.*\/auth\/v1/, ''), url, body, authz);
    return json(code, out);
  }
  if (url.pathname.includes('/rest/v1')) {
    const c = claimsOf(authz);
    try {
      const out = await rest(method, url, body, c && c.sub ? c : null);
      return out === undefined ? json(204) : json(200, out);
    } catch (e) {
      return json(400, { code: e.code || 'P0001', message: String(e.message || e), details: null, hint: null });
    }
  }
  return json(404, { msg: 'not found' });
}

// Daftar QR yang bisa "dipindai" di mode demo (kamera tidak tersedia di pratinjau).
// Query baca saja untuk komponen simulasi (dijalankan berurutan dengan request lain).
export const demoQuery = (sql) => serial(async () => (await (await getDb()).query(sql)).rows);

export const demoQrChoices = () => serial(async () => {
  const db = await getDb();
  const emp = await db.query(`select e.name, e.nik, e.role::text as role, e.qr_token from employees e where e.active order by e.role, e.name`);
  const req = await db.query(`select r.qr_token, e.name, r.type::text as type from requests r join employees e on e.id = r.employee_id
    where r.status = 'pending' and r.qr_token is not null and r.qr_expires > now() order by r.created_at desc`);
  return { employees: emp.rows, requests: req.rows };
});
