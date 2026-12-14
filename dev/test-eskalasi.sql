\set ON_ERROR_STOP 1
create or replace function pg_temp.check(t text, ok boolean) returns void language plpgsql as $$
begin if not coalesce(ok,false) then raise exception 'CHECK FAILED: %', t; end if; raise notice 'ok %', t; end $$;
create or replace function pg_temp.login(u text) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000'||u,false) $$;
reset role;
select id as budi from employees where name = 'Budi Santoso' \gset
select id as sari from employees where name = 'Sari Wulandari' \gset
select id as dewi from employees where name = 'Dewi Lestari' \gset
select id as rudi from employees where name = 'Rudi Hartono' \gset
select id as andi from employees where name = 'Andi Wirawan' \gset
select department as dept, zone as zn from employees where id = :'sari' \gset
update employees set department = :'dept', zone = :'zn' where id in (:'rudi', :'dewi', :'budi');
insert into shifts(code, name, start_time, end_time, is_work) values ('UJ', 'Uji', '00:01', ((now() at time zone 'Asia/Jakarta') + interval '10 minutes')::time(0), true)
on conflict (code) do update set start_time = excluded.start_time, end_time = excluded.end_time;
delete from pulang_requests where work_date = local_today();
delete from attendance where work_date = local_today() and employee_id in (:'budi', :'sari', :'dewi', :'rudi', :'andi');
insert into schedules(employee_id, work_date, shift_code) values (:'budi', local_today(), 'UJ'), (:'sari', local_today(), 'UJ')
on conflict (employee_id, work_date) do update set shift_code = excluded.shift_code;
insert into attendance(employee_id, work_date, check_in) values
  (:'budi', local_today(), now() - interval '5 hours'), (:'sari', local_today(), now() - interval '5 hours'),
  (:'rudi', local_today(), now() - interval '5 hours'), (:'andi', local_today(), now() - interval '5 hours');
-- Dewi (atasan) OFF → ke TL bagian sama yang bertugas (Rudi)
select pg_temp.login('05'); select pulang_request();
reset role;
select pg_temp.check('atasan off → TL bertugas', (select notified = array[:'rudi'::uuid] and stage = 1 from pulang_requests where employee_id = :'budi' and work_date = local_today()));
-- Dewi bertugas → langsung ke Dewi
insert into attendance(employee_id, work_date, check_in) values (:'dewi', local_today(), now() - interval '1 hour');
select pg_temp.login('06'); select pulang_request();
reset role;
select pg_temp.check('atasan bertugas → atasan', (select notified = array[:'dewi'::uuid] from pulang_requests where employee_id = :'sari' and work_date = local_today()));
select pg_temp.login('08');
select pg_temp.check('Rudi lihat Budi saja', jsonb_array_length(pulang_pending()) = 1);
select pg_temp.login('03');
select pg_temp.check('Manager belum lihat', jsonb_array_length(pulang_pending()) = 0);
-- 15 menit berlalu
reset role;
update pulang_requests set requested_at = now() - interval '16 minutes' where employee_id = :'budi' and work_date = local_today();
select pg_temp.check('eskalasi 1', pulang_escalate() = 1);
select pg_temp.check('naik ke manager bertugas', (select stage = 2 and :'andi'::uuid = any(notified) from pulang_requests where employee_id = :'budi' and work_date = local_today()));
select pg_temp.login('03');
select pg_temp.check('Manager kini lihat', jsonb_array_length(pulang_pending()) = 1);
select pg_temp.login('05');
select pg_temp.check('staff lihat menunggu', my_day()->'pulang'->>'waiting' like '%Andi%');
-- tidak ada TL & atasan bertugas → langsung manager
reset role;
delete from attendance where employee_id in (:'rudi', :'dewi') and work_date = local_today();
delete from pulang_requests where employee_id = :'sari' and work_date = local_today();
select pg_temp.login('06'); select pulang_request();
reset role;
select pg_temp.check('tanpa TL → manager langsung', (select stage = 2 and :'andi'::uuid = any(notified) from pulang_requests where employee_id = :'sari' and work_date = local_today()));
select 'UJI ESKALASI LULUS';
