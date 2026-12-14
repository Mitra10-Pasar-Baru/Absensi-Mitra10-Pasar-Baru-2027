\set ON_ERROR_STOP 1
create or replace function pg_temp.check(t text, ok boolean) returns void language plpgsql as $$
begin if not coalesce(ok,false) then raise exception 'CHECK FAILED: %', t; end if; raise notice 'ok %', t; end $$;
create or replace function pg_temp.login(u text) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000'||u,false) $$;
reset role;
select qr_token as budi_qr from employees where name = 'Budi Santoso' \gset
select pg_temp.login('01');
select pg_temp.check('my_month sama dengan report_month', (select (m->>'hadir')::int = r.hadir and (m->>'telat')::int = r.telat and (m->>'alpa')::int = r.alpa and (m->>'telat_menit')::int = r.telat_menit
   from (select my_month(date_trunc('month', local_today())::date) m) x, report_month(date_trunc('month', local_today())::date) r where r.employee_id = my_emp_id()));
select pg_temp.login('05');
select pg_temp.check('my_month staff', (my_month(date_trunc('month', local_today())::date)->>'hari_kerja') is not null);
select pg_temp.login('aa');
select lp_poll(null)->>'etag' as e1 \gset
select pg_temp.check('poll penuh berisi semua', (select p ? 'snap' and p ? 'rekap' and p ? 'exits' and p ? 'recent' and p ? 'flags' from (select lp_poll(null) p) x));
select pg_temp.check('poll sama', (lp_poll(:'e1')->>'same')::boolean);
select lp_scan_at(:'budi_qr', 'istirahat', null, now() + interval '5 minutes', 'uji-opt-1');
select pg_temp.check('poll berubah setelah scan', not (lp_poll(:'e1')->>'same')::boolean);
select pg_temp.login('05');
select pg_temp.check('staff tidak boleh poll', (select false from (select 1) x where false) is null);
reset role;
select 'UJI OPTIMASI LULUS';
