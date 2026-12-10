-- Uji 0018 (jadwal TL lewat pengajuan kelompok). Jalankan SETELAH test.sql dan test-upload.sql.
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
update settings set value = (local_today() + 5)::text where key = 'schedule_upload_trial_until';
\set m `date +%Y-%m-01`
-- TL001 (Dewi, atasan MG001): kelompok = semua TL dengan atasan MG001
select pg_temp.as_uid('00000000-0000-0000-0000-000000000004');
select pg_temp.check('kelompok TL = TL dengan atasan sama', (select array_agg(x->>'nik') from jsonb_array_elements(tl_group_info()->'tls') x) @> array['TL001','TL002','TL003']);
select pg_temp.check('template tim TL tanpa baris TL', not exists (select 1 from jsonb_array_elements(schedule_upload_info()->'employees') x where x->>'nik' like 'TL%'));
select pg_temp.expect_fail($q$select tl_schedule_submit(date_trunc('month', local_today())::date, '[{"nik":"ST001","days":{}}]')$q$);
select tl_schedule_submit(date_trunc('month', local_today())::date,
  jsonb_build_array(jsonb_build_object('nik','TL001','days', jsonb_build_object((local_today()+1)::text,'S')),
                    jsonb_build_object('nik','TL003','days', jsonb_build_object((local_today()+1)::text,'P'))), 'uji') as rid \gset
select pg_temp.expect_fail(format($q$select tl_schedule_decide(%s, true)$q$, :rid));
-- staff tidak bisa mengajukan
select pg_temp.as_uid('00000000-0000-0000-0000-000000000005');
select pg_temp.expect_fail($q$select tl_schedule_submit(date_trunc('month', local_today())::date, '[]')$q$);
-- Manager (atasan langsung): setuju -> menunggu SM
select pg_temp.as_uid('00000000-0000-0000-0000-000000000003');
select pg_temp.check('muncul di daftar manager', jsonb_array_length(tl_schedule_pending()) = 1);
select pg_temp.check('manager setuju -> menunggu_sm', tl_schedule_decide(:rid, true, 'ok') = 'menunggu_sm');
reset role;
select pg_temp.check('belum diterapkan sebelum SM', (select shift_code from schedules s join employees e on e.id = s.employee_id where e.nik = 'TL001' and work_date = local_today()+1) is distinct from 'S');
-- SM: tolak tanpa catatan ditolak, lalu setuju
select pg_temp.as_uid('00000000-0000-0000-0000-000000000001');
select pg_temp.check('muncul di daftar SM', jsonb_array_length(tl_schedule_pending()) = 1);
select pg_temp.expect_fail(format($q$select tl_schedule_decide(%s, false, '')$q$, :rid));
select pg_temp.check('SM setuju -> disetujui', tl_schedule_decide(:rid, true) = 'disetujui');
reset role;
select pg_temp.check('jadwal TL diterapkan', (select shift_code from schedules s join employees e on e.id = s.employee_id where e.nik = 'TL001' and work_date = local_today()+1) = 'S');
select pg_temp.check('langsung terlihat (schedule_live)', exists (select 1 from schedule_live l join employees e on e.id = l.employee_id where e.nik = 'TL003'));
-- pengajuan bulan depan: ditolak SM-step oleh manager dengan catatan, lalu ajukan ulang walau jendela tutup
select pg_temp.as_uid('00000000-0000-0000-0000-000000000004');
select tl_schedule_submit((date_trunc('month', local_today()) + interval '1 month')::date,
  jsonb_build_array(jsonb_build_object('nik','TL003','days', '{}'::jsonb))) as rid2 \gset
select pg_temp.as_uid('00000000-0000-0000-0000-000000000003');
select pg_temp.check('manager tolak', tl_schedule_decide(:rid2, false, 'perbaiki') = 'ditolak');
reset role;
update settings set value = '' where key = 'schedule_upload_trial_until';
select pg_temp.as_uid('00000000-0000-0000-0000-000000000004');
select pg_temp.check('ajukan ulang setelah ditolak walau tutup', tl_schedule_submit((date_trunc('month', local_today()) + interval '1 month')::date,
  jsonb_build_array(jsonb_build_object('nik','TL003','days', '{}'::jsonb))) > :rid2);
select pg_temp.check('TL bisa lihat riwayat kelompok', jsonb_array_length(tl_group_info()->'requests') = 3);
reset role;
