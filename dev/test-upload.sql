-- Uji 0016 (upload jadwal CSV). Jalankan SETELAH test.sql.
\set ON_ERROR_STOP 1
\pset tuples_only on
create or replace function pg_temp.as_uid(u text) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub',u,false) $$;
create or replace function pg_temp.check(label text, ok boolean) returns text language plpgsql as $$
begin if not ok then raise exception 'CHECK FAILED: %', label; end if; return 'ok ' || label; end $$;
create or replace function pg_temp.expect_fail(q text) returns text language plpgsql as $$
begin execute q; raise exception 'EXPECTED FAILURE DID NOT HAPPEN: %', q;
exception when others then if sqlerrm like 'EXPECTED%' then raise; end if; return 'ok ditolak: ' || left(sqlerrm, 70); end $$;

reset role;
update settings set value = '' where key = 'schedule_upload_trial_until';
-- staff tidak boleh
select pg_temp.as_uid('00000000-0000-0000-0000-000000000005');
select pg_temp.expect_fail($q$select schedule_upload_info()$q$);
-- TL Kasir: lingkup = semua karyawan bagian Kasir (termasuk TL lain di bagian itu)
select pg_temp.as_uid('00000000-0000-0000-0000-000000000004');
select pg_temp.check('lingkup TL = bagiannya + mobile bawahannya', (select bool_and(x->>'department' in ('Kasir','Sales · MOBILE')) and bool_or(x->>'nik' = 'TL003')
  from jsonb_array_elements(schedule_upload_info()->'employees') x));
select pg_temp.check('jendela tertutup bila bukan H-3..H+3', (schedule_upload_info()->>'open')::boolean = (schedule_upload_info()->>'in_window')::boolean);
reset role;
update settings set value = (local_today() + 5)::text where key = 'schedule_upload_trial_until';
select pg_temp.as_uid('00000000-0000-0000-0000-000000000004');
select pg_temp.check('uji coba membuka upload', (schedule_upload_info()->>'open')::boolean);
select schedule_upload(date_trunc('month', local_today())::date, jsonb_build_array(
  jsonb_build_object('nik','ST001','days', jsonb_build_object((local_today()+1)::text,'s', (local_today()-1)::text,'L')),
  jsonb_build_object('nik','TL002','days', jsonb_build_object((local_today()+1)::text,'P')),
  jsonb_build_object('nik','ST002','days', jsonb_build_object((local_today()+1)::text,'ZZ')))) as res \gset
reset role;
select pg_temp.check('1 karyawan tersimpan, 2 ditolak', (:'res'::jsonb->>'saved')::int = 1 and jsonb_array_length(:'res'::jsonb->'errors') = 2);
select pg_temp.check('tanggal lewat dilewati', (:'res'::jsonb->>'skipped_past')::int = 1);
select pg_temp.check('jadwal besok jadi S', (select shift_code from schedules s join employees e on e.id = s.employee_id where e.nik = 'ST001' and work_date = local_today()+1) = 'S');
select pg_temp.check('jadwal kemarin tetap P', (select shift_code from schedules s join employees e on e.id = s.employee_id where e.nik = 'ST001' and work_date = local_today()-1) = 'P');
select pg_temp.check('langsung berlaku (schedule_live)', exists (select 1 from schedule_live l join employees e on e.id = l.employee_id where e.nik = 'ST001'));
select pg_temp.check('tercatat di audit', exists (select 1 from audit_log where action = 'Upload jadwal CSV'));
-- bulan di luar yang dibuka ditolak
select pg_temp.as_uid('00000000-0000-0000-0000-000000000004');
select pg_temp.expect_fail($q$select schedule_upload((date_trunc('month', local_today()) + interval '3 month')::date, '[]')$q$);
reset role;
update settings set value = '' where key = 'schedule_upload_trial_until';
-- 0017: Sales MOBILE ikut atasan langsung
select pg_temp.as_uid('00000000-0000-0000-0000-000000000001');
select hr_save_employee(jsonb_build_object('nik','TLS5','name','TL Zona 5','role','team_leader','department','Sales','zone','ZONA 5','supervisor_id',(select id from employees where nik='MG001'))) as tls5 \gset
select hr_save_employee(jsonb_build_object('nik','TLS4','name','TL Zona 4','role','team_leader','department','Sales','zone','ZONA 4','supervisor_id',(select id from employees where nik='MG001'))) as tls4 \gset
select hr_save_employee(jsonb_build_object('nik','SM5','name','Sales Z5','role','staff','department','Sales','zone','ZONA 5','supervisor_id',:'tls4')) ;
select hr_save_employee(jsonb_build_object('nik','MOB1','name','Mobile milik TL5','role','staff','department','Sales','zone','MOBILE','supervisor_id',:'tls5'));
select hr_save_employee(jsonb_build_object('nik','MOB2','name','Mobile milik TL4','role','staff','department','Sales','zone','MOBILE','supervisor_id',:'tls4'));
reset role;
select pg_temp.check('TL5: staf zona 5 (walau atasan lain) + mobile bawahannya saja',
  (select array_agg(nik order by nik) from employees where id in (select upload_scope_ids(:'tls5'))) = array['MOB1','SM5','TLS5']);
select pg_temp.check('TL4: mobile bawahannya saja (staf zona 5 tidak)',
  (select array_agg(nik order by nik) from employees where id in (select upload_scope_ids(:'tls4'))) = array['MOB2','TLS4']);
