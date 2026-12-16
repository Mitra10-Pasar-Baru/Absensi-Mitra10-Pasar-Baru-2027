\set ON_ERROR_STOP 1
-- Jalankan setelah test.sql. Pulang tanpa approval tampil di Beranda TL dan bisa diputuskan.
create or replace function pg_temp.check(t text, ok boolean) returns void language plpgsql as $$
begin if not coalesce(ok,false) then raise exception 'CHECK FAILED: %', t; end if; raise notice 'ok %', t; end $$;
create or replace function pg_temp.login(u text) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000'||u,false) $$;
reset role;
select id as sari from employees where name = 'Sari Wulandari' \gset
select id as dewi, qr_token as dewi_qr from employees where name = 'Dewi Lestari' \gset
select id as wati from employees where name = 'Wati' \gset
select id as andi from employees where name = 'Andi Wirawan' \gset
select id as erik from employees where name = 'Erik Wijaya' \gset
update employees set department = 'Sales', zone = null where id in (:'sari', :'dewi', :'wati');
insert into shifts(code, name, start_time, end_time, is_work) values ('UK', 'Uji2', '00:01', ((now() at time zone 'Asia/Jakarta') + interval '3 hours')::time(0), true)
on conflict (code) do update set start_time = excluded.start_time, end_time = excluded.end_time;
delete from pulang_requests where work_date >= local_today() - 1;
delete from push_outbox;
delete from push_subscriptions;
delete from attendance where work_date = local_today() and employee_id in (:'sari', :'dewi', :'wati', :'andi');
insert into schedules(employee_id, work_date, shift_code) values (:'sari', local_today(), 'UK')
on conflict (employee_id, work_date) do update set shift_code = excluded.shift_code;
-- Dewi (atasan) off, Wati (TL Kasir) bertugas tapi belum aktifkan notifikasi HP
insert into attendance(employee_id, work_date, check_in) values (:'sari', local_today(), now() - interval '5 hours'),
  (:'wati', local_today(), now() - interval '2 hours'), (:'andi', local_today(), now() - interval '2 hours');
insert into push_subscriptions(employee_id, endpoint, p256dh, auth) values (:'andi', 'https://x/andi', 'k', 'a'), (:'dewi', 'https://x/dewi', 'k', 'a'), (:'sari', 'https://x/sari', 'k', 'a');
update attendance set check_out = now() where employee_id = :'sari' and work_date = local_today();
select pg_temp.check('tanpa: Wati + atasan langsung Dewi', (select status = 'tanpa' and :'wati'::uuid = any(notified) and :'dewi'::uuid = any(notified) from pulang_requests where employee_id = :'sari' and work_date = local_today()));
select pg_temp.check('push ke Dewi', exists (select 1 from push_outbox where employee_id = :'dewi' and title like 'Pulang tanpa approval%'));
select pg_temp.check('tidak naik ke Manager (Dewi punya push)', not (select :'andi'::uuid = any(notified) from pulang_requests where employee_id = :'sari' and work_date = local_today()));
reset role;
select pg_temp.login('09');
select pg_temp.check('Wati lihat di Beranda', (select (x->>'tanpa')::boolean from jsonb_array_elements(pulang_pending()) x limit 1));
reset role;
select id as rid from pulang_requests where employee_id = :'sari' and work_date = local_today() \gset
select pg_temp.login('04');
select pg_temp.check('Dewi lihat di Beranda', jsonb_array_length(pulang_pending()) = 1);
select pg_temp.check('setujui belakangan', (pulang_decide(array[:rid::bigint], true, :'dewi_qr')->>'done')::int = 1);
reset role;
select pg_temp.check('approved, tanda tetap', (select status = 'approved' and out_unapproved from pulang_requests where employee_id = :'sari' and work_date = local_today()));
select pg_temp.check('staff dapat kabar', exists (select 1 from push_outbox where employee_id = :'sari' and kind = 'keputusan'));
select pg_temp.login('04');
select pg_temp.check('hilang dari Beranda', jsonb_array_length(pulang_pending()) = 0);
-- Tidak ada penerima dengan notifikasi HP → naik ke Manager bertugas
reset role;
delete from push_subscriptions where employee_id = :'dewi';
delete from pulang_requests where employee_id = :'sari' and work_date = local_today();
update attendance set check_out = null where employee_id = :'sari' and work_date = local_today();
update attendance set check_out = now() where employee_id = :'sari' and work_date = local_today();
select pg_temp.check('tanpa push → Manager ikut', (select :'andi'::uuid = any(notified) from pulang_requests where employee_id = :'sari' and work_date = local_today()));
select pg_temp.check('push ke Andi', exists (select 1 from push_outbox where employee_id = :'andi'));
select 'UJI PULANG TANPA LULUS';
