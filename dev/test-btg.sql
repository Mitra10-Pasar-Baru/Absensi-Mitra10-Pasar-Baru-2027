\set ON_ERROR_STOP 1
reset role;
-- Budi: 2 hari tugas BTG di bulan ini (sebelum/hari ini), tanpa absen
select id as budi from employees where name = 'Budi Santoso' \gset
delete from attendance where employee_id = :'budi' and work_date in (date_trunc('month', local_today())::date, date_trunc('month', local_today())::date + 1);
insert into schedules (employee_id, work_date, shift_code) values (:'budi', date_trunc('month', local_today())::date, 'BTG'), (:'budi', date_trunc('month', local_today())::date + 1, 'BTG')
  on conflict (employee_id, work_date) do update set shift_code = 'BTG';
select set_config('request.jwt.claim.sub', (select user_id::text from employees where id = :'budi'), false);
set role authenticated;
select (my_month(date_trunc('month', local_today())::date)) m \gset
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
set role authenticated;
select hadir, alpa, hari_kerja from report_month(date_trunc('month', local_today())::date) where employee_id = :'budi' \gset r_
reset role;
do $$ begin
  if (select count(*) from shifts where code='BTG' and present and not is_work) <> 1 then raise exception 'BTG tidak ada'; end if;
end $$;
select :'m'::jsonb->>'hadir' mh, :r_hadir rh, :r_alpa ra, :r_hari_kerja rk;
select case when (:'m'::jsonb->>'hadir')::int = :r_hadir then 'UJI BTG LULUS' else 'UJI BTG GAGAL' end;
