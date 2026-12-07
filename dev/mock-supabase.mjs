// Server tiruan Supabase untuk pengujian lokal SAJA (bukan untuk produksi).
// /rest/v1 → PostgREST (port 3000); /auth/v1 → auth sederhana dengan JWT HS256.
// Pakai: node dev/mock-supabase.mjs   (butuh Postgres lokal + PostgREST, lihat dev/README.md)
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const SECRET = process.env.JWT_SECRET || 'dev-secret-dev-secret-dev-secret-0123456789';
const PG = (process.env.PGHOST || '/var/tmp/pg');
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
export const sign = (payload) => {
  const h = b64({ alg: 'HS256', typ: 'JWT' }), p = b64(payload);
  return `${h}.${p}.${crypto.createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`;
};
const verify = (t) => {
  const [h, p, s] = (t || '').split('.');
  if (!s || crypto.createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url') !== s) return null;
  return JSON.parse(Buffer.from(p, 'base64url').toString());
};
const q = (text, ...args) => execFileSync('psql', ['-h', PG, '-p', '54322', '-U', 'postgres', '-d', 'absensi', '-tAq', '-v', 'ON_ERROR_STOP=1',
  ...args.flatMap((a, i) => ['-v', `a${i + 1}=${a}`])], { input: text.replace(/\$(\d)/g, (_, n) => `:'a${n}'`), encoding: 'utf8' }).trim();

// --- Pengganti PostgREST minimal: cukup untuk query yang dipakai aplikasi ini ---
const lit = (v) => v === null || v === undefined ? 'NULL'
  : Array.isArray(v) && !v.some((x) => x && typeof x === 'object') ? `'{${v.map((x) => String(x).replace(/[{}",\\]/g, '')).join(',')}}'`
  : typeof v === 'object' ? `'${JSON.stringify(v).replace(/'/g, "''")}'` : `'${String(v).replace(/'/g, "''")}'`;
const ident = (x) => { if (!/^[a-z_][a-z0-9_]*$/.test(x)) throw new Error('bad identifier ' + x); return x; };
const OPS = { eq: '=', gte: '>=', lte: '<=', gt: '>', lt: '<', neq: '<>' };
function runAs(claims, query) {
  if (process.env.DEBUG_SQL) console.error(query);
  const script = `\\set ON_ERROR_STOP 1\nbegin;\n\\o /dev/null\nselect set_config('role', ${lit(claims.sub ? 'authenticated' : 'anon')}, true), set_config('request.jwt.claims', ${lit(claims)}, true), set_config('request.jwt.claim.sub', ${lit(claims.sub || '')}, true);\n\\o\n${query};\ncommit;\n`;
  const out = execFileSync('psql', ['-h', PG, '-p', '54322', '-U', 'postgres', '-d', 'absensi', '-tAq'], { input: script, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  return out ? JSON.parse(out) : undefined;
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
function rest(method, url, body, claims) {
  const path = url.pathname.replace('/rest/v1/', '');
  const P = url.searchParams;
  if (path.startsWith('rpc/')) {
    const fn = ident(path.slice(4));
    const meta = runAs({ role: 'anon' }, `select to_jsonb(array[proretset::text, prorettype::regtype::text]) from pg_proc where proname = ${lit(fn)} and pronamespace = 'public'::regnamespace limit 1`);
    const args = Object.entries(body).map(([k, v]) => `${ident(k)} => ${lit(v)}`).join(', ');
    if (meta[0] === 'true') return runAs(claims, `select coalesce(jsonb_agg(to_jsonb(r)), '[]') from public.${fn}(${args}) r`);
    if (meta[1] === 'void') { runAs(claims, `select to_jsonb(public.${fn}(${args})::text)`); return null; }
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
    runAs(claims, `with u as (update public.${table} set ${sets}${where(P)} returning 1) select null from u limit 0`);
    return undefined;
  }
  throw new Error('unsupported ' + method);
}

const session = (u) => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const user = { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  return { access_token: sign({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', exp }), token_type: 'bearer',
    expires_in: 3600, expires_at: exp, refresh_token: sign({ sub: u.id, email: u.email, typ: 'refresh' }), user };
};
const findUser = (email) => { const r = q('select id, encrypted_password from auth.users where email = $1', email); if (!r) return null; const [id, pw] = r.split('|'); return { id, email, pw }; };

const send = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
const readBody = (req) => new Promise((r) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => r(d)); });

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204);
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/rest/v1')) {
    const raw = await readBody(req);
    const claims = verify((req.headers.authorization || '').replace(/^Bearer /, '')) || { role: 'anon' };
    try {
      const out = rest(req.method, url, raw ? JSON.parse(raw) : {}, claims.sub ? claims : { role: 'anon' });
      return out === undefined ? send(res, 204) : send(res, 200, out);
    } catch (e) {
      const m = String(e.stderr || e.message).match(/ERROR:\s+(.*)/);
      return send(res, 400, { code: 'P0001', message: m ? m[1] : String(e.message), details: null, hint: null });
    }
  }
  if (url.pathname.startsWith('/auth/v1')) {
    const body = JSON.parse((await readBody(req)) || '{}');
    const path = url.pathname.replace('/auth/v1', '');
    if (path === '/signup') {
      if (findUser(body.email)) return send(res, 422, { code: 422, msg: 'User already registered', error_code: 'user_already_exists' });
      if ((body.password || '').length < 6) return send(res, 422, { code: 422, msg: 'Password should be at least 6 characters.' });
      const id = q('insert into auth.users(email, encrypted_password) values ($1, $2) returning id', body.email, body.password).split('\n')[0];
      return send(res, 200, session({ id, email: body.email }));
    }
    if (path === '/token') {
      const gt = url.searchParams.get('grant_type');
      if (gt === 'password') {
        const u = findUser(body.email);
        if (!u || u.pw !== body.password) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        return send(res, 200, session(u));
      }
      const r = verify(body.refresh_token);
      if (!r) return send(res, 400, { error: 'invalid_grant', msg: 'Invalid Refresh Token' });
      return send(res, 200, session({ id: r.sub, email: r.email }));
    }
    if (path === '/user') {
      const t = verify((req.headers.authorization || '').replace(/^Bearer /, ''));
      if (!t || !t.sub) return send(res, 401, { msg: 'invalid' });
      return send(res, 200, { id: t.sub, email: t.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} });
    }
    if (path === '/logout') return send(res, 204);
    return send(res, 404, { msg: 'not found' });
  }
  send(res, 404, { msg: 'not found' });
}).listen(54321, () => console.log('mock supabase on :54321, anon key:', sign({ role: 'anon' })));
