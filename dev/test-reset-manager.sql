\set ON_ERROR_STOP 1
-- Reset kata sandi oleh Manager on duty / HR (0039 + 0040). Jalankan setelah dev/test.sql.
create or replace function pg_temp.check(t text, ok boolean) returns void language plpgsql as $$
begin if not coalesce(ok,false) then raise exception 'CHECK FAILED: %', t; end if; raise notice 'ok %', t; end $$;
create or replace function pg_temp.as_(p uuid) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub', p::text, false) $$;
reset role;
select id as st, nik as st_nik, supervisor_id as tl from employees where nik = 'ST003' \gset
select id as mg1, user_id as mg1_u from employees where nik = 'MG001' \gset
select id as hr, user_id as hr_u from employees where nik = 'HR001' \gset
select id as sm, user_id as sm_u from employees where nik = 'SM001' \gset
select user_id as tl_u from employees where id = :'tl' \gset
-- Manager kedua dengan akun
insert into auth.users(id) values ('00000000-0000-0000-0000-0000000000f2') on conflict do nothing;
insert into employees(nik, name, role, department, user_id) values ('MG002', 'Riki Setiawan', 'manager', 'Store', '00000000-0000-0000-0000-0000000000f2')
on conflict (nik) do update set user_id = excluded.user_id returning id as mg2 \gset
delete from attendance where work_date >= local_today() - 1;
insert into push_subscriptions(employee_id, endpoint, p256dh, auth)
select id, 'https://x/' || nik, 'p', 'a' from employees where id in (:'mg1', :'mg2', :'hr', :'sm', :'tl') on conflict do nothing;

-- Tidak ada Manager on duty: semua Manager boleh, TL tidak
set role anon;
select request_password_reset(:'st_nik') as r1 \gset
reset role;
select pg_temp.check('bertugas kosong', (:'r1'::jsonb->'bertugas'->'manager') = '[]' and (:'r1'::jsonb->'bertugas'->'hr') = '[]');
select id as rid from pw_reset_requests where employee_id = :'st' and status = 'menunggu' \gset
select pg_temp.as_(:'mg1_u');
select pg_temp.check('MG001 lihat (tidak ada manager on duty)', jsonb_array_length(pw_reset_pending_v2()) = 1);
select pg_temp.as_(:'tl_u');
select pg_temp.check('TL tidak lihat (v2)', jsonb_array_length(pw_reset_pending_v2()) = 0);
do $$ begin perform pw_reset_reject_v2(currval(pg_get_serial_sequence('pw_reset_requests','id'))); raise exception 'SALAH'; exception when others then if sqlerrm = 'SALAH' then raise; end if; end $$;
reset role;
select pg_temp.check('notif: 2 manager + HR + SM, TL tidak', (select array_agg(employee_id order by employee_id) from push_outbox where url = '#/reset/' || :rid)
  = (select array_agg(x order by x) from unnest(array[:'mg1'::uuid, :'mg2'::uuid, :'hr'::uuid, :'sm'::uuid]) x));

-- MG002 & HR on duty: MG001 tidak lagi
insert into attendance(employee_id, work_date, check_in) values (:'mg2', local_today(), now() - interval '2 hours'), (:'hr', local_today(), now() - interval '2 hours');
set role anon;
select request_password_reset(:'st_nik') as r2 \gset
reset role;
select pg_temp.check('bertugas berisi Riki & HR', (:'r2'::jsonb->'bertugas'->'manager') = '["Riki Setiawan"]' and jsonb_array_length(:'r2'::jsonb->'bertugas'->'hr') = 1);
select id as rid2 from pw_reset_requests where employee_id = :'st' and status = 'menunggu' \gset
select pg_temp.check('notif hanya Riki + HR + SM', (select count(*) from push_outbox where url = '#/reset/' || :rid2) = 3
  and not exists (select 1 from push_outbox where url = '#/reset/' || :rid2 and employee_id in (:'mg1', :'tl')));
select pg_temp.as_(:'mg1_u');
select pg_temp.check('MG001 tidak on duty → tidak lihat', jsonb_array_length(pw_reset_pending_v2()) = 0);
select pg_temp.as_(:'hr_u');
select pg_temp.check('HR lihat', jsonb_array_length(pw_reset_pending_v2()) = 1);
select pg_temp.as_('00000000-0000-0000-0000-0000000000f2');
select pg_temp.check('Riki lihat', jsonb_array_length(pw_reset_pending_v2()) = 1);
select pg_temp.check('kartu salah', (pw_reset_resolve_v2(:rid2, 'M10-salah')->>'ok') = 'false');
select pw_reset_resolve_v2(:rid2, :'st_nik') as res \gset
reset role;
select pg_temp.check('kode dibuat oleh Riki', (:'res'::jsonb->>'ok') = 'true' and (select handled_by from pw_reset_requests where id = :rid2) = :'mg2');
-- tanpa scan: hanya SM
set role anon; select request_password_reset(:'st_nik'); reset role;
select id as rid3 from pw_reset_requests where employee_id = :'st' and status = 'menunggu' \gset
select pg_temp.as_('00000000-0000-0000-0000-0000000000f2');
do $$ begin perform pw_reset_resolve_v2(currval(pg_get_serial_sequence('pw_reset_requests','id')), null); raise exception 'SALAH'; exception when others then if sqlerrm = 'SALAH' then raise; end if; end $$;
select pg_temp.as_(:'sm_u');
select pg_temp.check('SM masuk kerja: tidak boleh jarak jauh', not my_jarak_jauh());
do $$ begin perform pw_reset_resolve_v2(currval(pg_get_serial_sequence('pw_reset_requests','id')), null); raise exception 'SALAH'; exception when others then if sqlerrm = 'SALAH' then raise; end if; end $$;
reset role;
insert into schedules(employee_id, work_date, shift_code) values (:'sm', local_today(), 'C') on conflict (employee_id, work_date) do update set shift_code = 'C';
select pg_temp.as_(:'sm_u');
select pg_temp.check('SM cuti: boleh jarak jauh', my_jarak_jauh());
select pw_reset_resolve_v2(:rid3, null) as res3 \gset
reset role;
select pg_temp.check('SM tanpa scan → kode, remote', (:'res3'::jsonb->>'remote') = 'true' and (select handled_by from pw_reset_requests where id = :rid3) = :'sm');
reset role; delete from schedules where employee_id = :'hr' and work_date = local_today();
select pg_temp.as_(:'hr_u');
select pg_temp.check('HR masuk kerja: tidak boleh jarak jauh', not my_jarak_jauh());
reset role;
delete from pw_reset_requests where employee_id = :'st' and status <> 'menunggu';
insert into schedules(employee_id, work_date, shift_code) values (:'hr', local_today(), 'BTG') on conflict (employee_id, work_date) do update set shift_code = 'BTG';
set role anon; select request_password_reset(:'st_nik'); reset role;
select id as rid4 from pw_reset_requests where employee_id = :'st' and status = 'menunggu' \gset
select pg_temp.as_(:'hr_u');
select pg_temp.check('HR BTG: boleh jarak jauh', my_jarak_jauh());
select pg_temp.check('HR BTG: reset tanpa scan', (pw_reset_resolve_v2(:rid4, null)->>'remote') = 'true');
reset role;
delete from schedules where employee_id = :'hr' and work_date = local_today();
select pg_temp.check('0040: fungsi lama pakai jarak_jauh_ok_', (select bool_and(pg_get_functiondef(p.oid) like '%jarak_jauh_ok_%') from pg_proc p where proname in ('decide_request','pulang_decide','reg_decide','tl_note_set')));
delete from schedules where employee_id = :'sm' and work_date = local_today();
-- live (0040): fungsi lama ikut aturan baru
select pg_temp.as_(:'tl_u');
select pg_temp.check('TL tidak lihat (lama, setelah 0040)', jsonb_array_length(pw_reset_pending()) = 0);
reset role;
-- akun SM hanya oleh SM
select nik as sm_nik from employees where id = :'sm' \gset
set role anon; select request_password_reset(:'sm_nik'); reset role;
select pg_temp.as_('00000000-0000-0000-0000-0000000000f2');
select pg_temp.check('Riki tidak lihat permintaan SM', jsonb_array_length(pw_reset_pending_v2()) = 0);
reset role;
delete from attendance where employee_id in (:'mg2', :'hr') and work_date = local_today();
