\set ON_ERROR_STOP 1
-- Jalankan setelah test.sql: izin pulang hanya untuk Sales.
create or replace function pg_temp.check(t text, ok boolean) returns void language plpgsql as $$
begin if not coalesce(ok,false) then raise exception 'CHECK FAILED: %', t; end if; raise notice 'ok %', t; end $$;
reset role;
select id as sari from employees where name = 'Sari Wulandari' \gset
select id as spg from employees where name = 'Spg Cat' \gset
select pg_temp.check('Kasir tidak wajib', not pulang_required_(:'sari'));
select pg_temp.check('Sales wajib', pulang_required_(:'spg'));
insert into shifts(code, name, start_time, end_time, is_work) values ('UK', 'Uji2', '00:01', ((now() at time zone 'Asia/Jakarta') + interval '3 hours')::time(0), true)
on conflict (code) do update set start_time = excluded.start_time, end_time = excluded.end_time;
delete from pulang_requests where work_date >= local_today() - 1;
delete from attendance where work_date = local_today() and employee_id in (:'sari', :'spg');
insert into schedules(employee_id, work_date, shift_code) values (:'sari', local_today(), 'UK'), (:'spg', local_today(), 'UK')
on conflict (employee_id, work_date) do update set shift_code = excluded.shift_code;
insert into attendance(employee_id, work_date, check_in) values (:'sari', local_today(), now() - interval '5 hours'), (:'spg', local_today(), now() - interval '5 hours');
update attendance set check_out = now() where employee_id in (:'sari', :'spg') and work_date = local_today();
select pg_temp.check('Kasir pulang: tidak ada tanpa approval', not exists (select 1 from pulang_requests where employee_id = :'sari'));
select pg_temp.check('Sales pulang: tanpa approval', exists (select 1 from pulang_requests where employee_id = :'spg' and status = 'tanpa'));
select pg_temp.check('snapshot pa hanya Sales', position('e.department = ''Sales'' and coalesce(w.is_work' in pg_get_functiondef('lp_snapshot()'::regprocedure)) > 0);
select 'UJI PULANG SALES LULUS';
