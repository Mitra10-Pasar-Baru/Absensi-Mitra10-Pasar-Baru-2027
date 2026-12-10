-- Uji 0007–0008 (LP-PK, izin pakai HP & dinas luar). Jalankan SETELAH dev/test.sql.
\set ON_ERROR_STOP 1
\pset tuples_only on
create or replace function pg_temp.as_uid(u text) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub',u,false) $$;
create or replace function pg_temp.login(u int) returns void language sql as $$
  select pg_temp.as_uid('00000000-0000-0000-0000-00000000000'||u) $$;
create or replace function pg_temp.expect_fail(q text) returns text language plpgsql as $$
begin execute q; raise exception 'EXPECTED FAILURE DID NOT HAPPEN: %', q;
exception when others then if sqlerrm like 'EXPECTED%' then raise; end if; return 'ok ditolak: ' || sqlerrm; end $$;
create or replace function pg_temp.check(label text, ok boolean) returns text language plpgsql as $$
begin if not ok then raise exception 'CHECK FAILED: %', label; end if; return 'ok ' || label; end $$;

-- Akun LP-PK (dibuat Store Manager lewat SQL, seperti di produksi)
reset role;
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000aa','lp@x');
insert into employees(nik, name, role, department, supervisor_id, lp_pintu, user_id)
values ('LP-PK','LP-PK','staff','LP',(select id from employees where role='store_manager'),true,'00000000-0000-0000-0000-0000000000aa');
insert into auth.users(id,email) values ('00000000-0000-0000-0000-000000000005','budi2@x') on conflict do nothing;
update employees set user_id = '00000000-0000-0000-0000-000000000005' where nik = 'ST001'; -- akun Budi direset di test.sql
-- jadwal hari ini: Budi pagi, Sari libur
select hr_set_schedules(jsonb_build_array(
  jsonb_build_object('employee_id',(select id from employees where nik='ST001'),'work_date',local_today(),'shift_code','P'),
  jsonb_build_object('employee_id',(select id from employees where nik='ST002'),'work_date',local_today(),'shift_code','L')))
  from (select pg_temp.login(1)) x;

-- Pengajuan Budi
select pg_temp.login(5);
select pg_temp.expect_fail($q$select submit_request('pakai_hp', local_today(), null, 'telepon keluarga')$q$);
select pg_temp.expect_fail($q$select submit_request('pakai_hp', local_today(), null, 'x', null, '10:30', '10:00')$q$);
select pg_temp.expect_fail($q$select submit_request('dinas_luar', local_today()-1, null, 'x', null, '10:00', '11:00')$q$);
select pg_temp.expect_fail($q$select submit_request('dinas_luar', local_today(), local_today()+1, 'x', null, '10:00', '11:00')$q$);
select submit_request('pakai_hp', local_today(), null, 'telepon keluarga', null, '00:00', '23:59') as hp \gset
select pg_temp.check('jam tersimpan', (select corr_in = '00:00' and corr_out = '23:59' from requests where id = :hp));
select pg_temp.expect_fail($q$select lp_rekap()$q$);
select pg_temp.expect_fail($q$select lp_izin()$q$);
select pg_temp.check('profil budi bukan LP', (my_profile()->>'lp_pintu')::boolean = false and (my_profile()->>'can_lp_report')::boolean = false);

-- Sari: dinas luar, dibiarkan menunggu
select pg_temp.login(6);
select submit_request('dinas_luar', local_today(), null, 'ambil barang di gudang pusat', null, '13:00', '15:00') as dl \gset

-- TL menyetujui izin HP Budi; jadwal tidak berubah
select pg_temp.login(4);
select pg_temp.check('masuk daftar approval TL', exists (select 1 from jsonb_array_elements(my_approvals()) a where (a->>'id')::bigint = :hp));
select 'setujui hp', decide_request(:hp, true, 'oke', p_card => my_profile()->>'qr_token')->>'status';
select pg_temp.check('jadwal budi tetap P', (select shift_code from schedules where employee_id = (select id from employees where nik='ST001') and work_date = local_today()) = 'P');

-- LP-PK
select pg_temp.as_uid('00000000-0000-0000-0000-0000000000aa');
select pg_temp.check('profil LP', (my_profile()->>'lp_pintu')::boolean and (my_profile()->>'can_lp_report')::boolean and my_profile()->>'role_label' = 'LP-PK');
select pg_temp.check('rekap tanpa akun LP', not exists (select 1 from jsonb_array_elements(lp_rekap()) r where r->>'nik' = 'LP-PK'));
select pg_temp.check('rekap budi terjadwal pagi', exists (select 1 from jsonb_array_elements(lp_rekap()) r where r->>'nik' = 'ST001' and r->>'shift' = 'P'
  and r->>'status' in ('tidak_hadir','belum_mulai')));
select pg_temp.check('rekap sari libur', exists (select 1 from jsonb_array_elements(lp_rekap()) r where r->>'nik' = 'ST002' and r->>'status' = 'libur'));
select pg_temp.check('filter bagian', jsonb_array_length(lp_rekap(null, 'Kasir')) >= 2 and jsonb_array_length(lp_rekap(null, 'TidakAda')) = 0);
select pg_temp.check('izin HP disetujui & berlangsung', exists (select 1 from jsonb_array_elements(lp_izin(null,'pakai_hp')) r
  where (r->>'id')::bigint = :hp and r->>'status' = 'approved' and r->>'phase' = 'berlangsung' and r->>'decider' = 'Dewi Lestari'));
select pg_temp.check('dinas luar menunggu', exists (select 1 from jsonb_array_elements(lp_izin(null,'dinas_luar')) r
  where (r->>'id')::bigint = :dl and r->>'status' = 'pending' and r->>'phase' is null));
select pg_temp.check('semua izin', jsonb_array_length(lp_izin()) = 2);
select pg_temp.check('LP tidak lihat tabel absen orang lain', (select count(*) from attendance) = 0 and (select count(*) from requests) = 0);
select pg_temp.check('LP tidak punya approval', jsonb_array_length(my_approvals()) = 0);
select pg_temp.expect_fail(format($q$select decide_request(%s, true)$q$, :dl));
select pg_temp.expect_fail($q$select submit_request('izin', local_today()+1, null, 'x')$q$);
select pg_temp.expect_fail($q$select hr_save_employee(jsonb_build_object('nik','X9','name','Hack','role','staff'))$q$);
select pg_temp.expect_fail($q$update employees set name = 'x'$q$);
select pg_temp.expect_fail($q$select lp_check()$q$);

-- Manager & Store Manager juga boleh melihat rekap LP; Team Leader tidak
select pg_temp.login(3); select pg_temp.check('manager lihat rekap', jsonb_array_length(lp_rekap()) > 0);
select pg_temp.login(1); select pg_temp.check('SM lihat izin', jsonb_array_length(lp_izin()) = 2);
select pg_temp.login(4); select pg_temp.expect_fail($q$select lp_rekap()$q$);

-- Anon tidak bisa
reset request.jwt.claim.sub; set role anon;
select pg_temp.expect_fail($q$select lp_izin()$q$);
reset role;
select 'SEMUA UJI LP LULUS';
