\set ON_ERROR_STOP 1
create or replace function pg_temp.check(t text, ok boolean) returns void language plpgsql as $$
begin if not coalesce(ok,false) then raise exception 'CHECK FAILED: %', t; end if; raise notice 'ok %', t; end $$;
create or replace function pg_temp.login(u int) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000'||u,false) $$;
reset role;
select id as st, nik as st_nik, qr_token as st_qr, supervisor_id as st_sup from employees where nik = 'ST003' \gset
select pg_temp.check('ST003 punya atasan', :'st_sup' is not null);
-- anon minta reset
set role anon;
select request_password_reset(lower(:'st_nik')) as r1 \gset
reset role;
select pg_temp.check('nama atasan disingkat', (:'r1'::jsonb->>'atasan') like '%.' or (:'r1'::jsonb->>'atasan') not like '% %');
select id as rid from pw_reset_requests where employee_id = :'st' and status = 'menunggu' \gset
-- atasan melihat & memproses
select user_id as sup_uid from employees where id = :'st_sup' \gset
select set_config('role','authenticated',false), set_config('request.jwt.claim.sub', :'sup_uid', false);
select pg_temp.check('masuk daftar atasan', exists (select 1 from jsonb_array_elements(pw_reset_pending()) x where (x->>'id')::bigint = :rid));
select pg_temp.check('kartu salah ditolak', (pw_reset_resolve(:rid, 'M10-salah')->>'ok') = 'false');
select pw_reset_resolve(:rid, :'st_nik') as res \gset
reset role;
select pg_temp.check('kode dibuat', length(:'res'::jsonb->>'code') = 8);
select pg_temp.check('akun diputus & kode 24 jam', (select user_id is null and activation_expires < now() + interval '25 hours' from employees where id = :'st'));
select pg_temp.check('status selesai', (select status from pw_reset_requests where id = :rid) = 'selesai');
do $$ begin perform request_password_reset('TIDAK-ADA'); raise exception 'SALAH'; exception when others then if sqlerrm = 'SALAH' then raise; end if; end $$;
-- massal oleh admin: lewati yang sudah punya akun
select user_id as adm from employees where role = 'store_manager' and user_id is not null limit 1 \gset
select set_config('role','authenticated',false), set_config('request.jwt.claim.sub', :'adm', false);
select hr_issue_activation_bulk(array(select id from employees where active and not lp_pintu)) as b \gset
select pg_temp.check('massal melewati akun aktif', (:'b'::jsonb->>'dilewati')::int >= 1 and (:'b'::jsonb->>'dibuat')::int >= 1);
select pg_temp.check('slip berisi kode', (select bool_and(length(x->>'code') = 8) from jsonb_array_elements(hr_activation_slips(array(select id from employees))) x));
reset role;
select pg_temp.check('akun aktif tidak diputus', (select count(*) from employees where user_id is not null) >= 1);
select 'SEMUA UJI RESET LULUS';
