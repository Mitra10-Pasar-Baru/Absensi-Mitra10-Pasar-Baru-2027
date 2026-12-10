-- Uji 0010 (tablet pintu LP-PK, tarik data Excel). Jalankan SETELAH dev/test.sql dan dev/test-lp.sql.
\set ON_ERROR_STOP 1
\pset tuples_only on
create or replace function pg_temp.as_uid(u text) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub',u,false) $$;
create or replace function pg_temp.login(u int) returns void language sql as $$
  select pg_temp.as_uid('00000000-0000-0000-0000-00000000000'||u) $$;
create or replace function pg_temp.lp() returns void language sql as $$ select pg_temp.as_uid('00000000-0000-0000-0000-0000000000aa') $$;
create or replace function pg_temp.expect_fail(q text) returns text language plpgsql as $$
begin execute q; raise exception 'EXPECTED FAILURE DID NOT HAPPEN: %', q;
exception when others then if sqlerrm like 'EXPECTED%' then raise; end if; return 'ok ditolak: ' || sqlerrm; end $$;
create or replace function pg_temp.check(label text, ok boolean) returns text language plpgsql as $$
begin if not ok then raise exception 'CHECK FAILED: %', label; end if; return 'ok ' || label; end $$;

reset role;
select qr_token as qr_budi from employees where nik='ST001' \gset
select qr_token as qr_sari from employees where nik='ST002' \gset
select qr_token as qr_lp from employees where nik='LP-PK' \gset
select pg_temp.check('setting batas istirahat', setting_int('break_minutes', 0) = 60);

-- Bukan LP tidak boleh scan pintu
select pg_temp.login(1);
select pg_temp.expect_fail(format($q$select lp_scan(%L, 'absen')$q$, :'qr_budi'));

select pg_temp.lp();
select pg_temp.expect_fail(format($q$select lp_scan(%L, 'apa')$q$, :'qr_budi'));
select pg_temp.check('QR asing', lp_scan('garbage', 'absen')->>'status' = 'tidak_dikenal');
select pg_temp.check('QR akun LP sendiri ditolak', lp_scan(:'qr_lp', 'absen')->>'status' = 'tidak_dikenal');
-- Absen (Budi sudah absen hari ini? test.sql memakai kemarin) -> masuk/pulang sesuai attendance_punch
select lp_scan(:'qr_budi', 'absen') as r1 \gset
select pg_temp.check('absen tercatat', (:'r1'::jsonb)->>'status' = 'ok' and (:'r1'::jsonb)->>'kind' in ('masuk','pulang'));
select pg_temp.check('absen ganda', lp_scan(:'qr_budi', 'absen')->>'status' = 'duplikat');

-- Istirahat keluar lalu kembali lewat batas
select pg_temp.check('istirahat keluar', lp_scan(:'qr_budi', 'istirahat')->>'kind' = 'istirahat_keluar');
select pg_temp.check('istirahat ganda', lp_scan(:'qr_budi', 'istirahat')->>'status' = 'duplikat');
reset role;
update door_exits set out_at = now() - interval '75 minutes' where employee_id = (select id from employees where nik='ST001') and kind='istirahat';
update scan_log set scanned_at = now() - interval '75 minutes' where kind like 'istirahat_%';
select pg_temp.lp();
select lp_scan(:'qr_budi', 'istirahat') as r2 \gset
select pg_temp.check('istirahat kembali lewat batas', (:'r2'::jsonb)->>'kind' = 'istirahat_kembali' and (:'r2'::jsonb)->>'verdict' = 'lewat_batas' and ((:'r2'::jsonb)->>'minutes')::int >= 75);

-- Dinas luar Sari: ada pengajuan menunggu dari test-lp (13:00-15:00) -> menunggu_approval
select lp_scan(:'qr_sari', 'dinas_luar') as r3 \gset
select pg_temp.check('dinas luar izin belum disetujui', (:'r3'::jsonb)->>'kind' = 'dinas_keluar' and (:'r3'::jsonb)->>'verdict' = 'menunggu_approval');
select pg_temp.check('daftar keluar: Sari masih di luar, izin belum disetujui', exists (select 1 from jsonb_array_elements(lp_exits()) x
  where x->>'nik' = 'ST002' and x->>'status' = 'dinas_tanpa_izin' and x->>'back_at' is null));
select pg_temp.check('daftar keluar: Budi kembali lewat batas', exists (select 1 from jsonb_array_elements(lp_exits()) x
  where x->>'nik' = 'ST001' and x->>'status' = 'kembali_lewat'));
select pg_temp.check('yang masih di luar paling atas', (lp_exits()->0->>'nik') = 'ST002');
select pg_temp.check('scan terakhir', jsonb_array_length(lp_recent_scans()) >= 4);
select pg_temp.check('dinas Sari tertaut ke pengajuan menunggu', (select request_id is not null from door_exits where employee_id = (select id from employees where nik='ST002')));

-- Dinas luar dengan izin disetujui (Budi, izin dibuat & disetujui TL)
select pg_temp.login(5);
select submit_request('dinas_luar', local_today(), null, 'ke bank', null, '00:00', '23:58') as dl2 \gset
select pg_temp.login(4); select decide_request(:dl2, true, p_card => my_profile()->>'qr_token')->>'status';
select pg_temp.lp();
select lp_scan(:'qr_budi', 'dinas_luar') as r4 \gset
select pg_temp.check('dinas luar disetujui', (:'r4'::jsonb)->>'verdict' = 'ok' and (:'r4'::jsonb)->'request'->>'status' = 'approved');
select pg_temp.check('dinas luar terhubung izin', exists (select 1 from jsonb_array_elements(lp_exits()) x where x->>'nik' = 'ST001' and x->>'status' = 'dinas_luar'));
select pg_temp.check('LP tidak bisa tarik data', (select pg_temp.expect_fail($q$select hr_export_absensi(local_today()-7, local_today())$q$)) like 'ok%');

-- Tarik data
select pg_temp.login(3); select pg_temp.expect_fail($q$select hr_export_absensi(local_today()-7, local_today())$q$);
select pg_temp.login(4); select pg_temp.expect_fail($q$select hr_export_absensi(local_today()-7, local_today())$q$);
select pg_temp.login(2);
select pg_temp.expect_fail($q$select hr_export_absensi(local_today(), local_today()-1)$q$);
select pg_temp.expect_fail($q$select hr_export_absensi(local_today()-400, local_today())$q$);
select hr_export_absensi(local_today()-6, local_today(), null, null, 'Mingguan') as ex \gset
select pg_temp.check('baris harian = karyawan x hari', jsonb_array_length((:'ex'::jsonb)->'days') = jsonb_array_length((:'ex'::jsonb)->'employees') * 7);
select pg_temp.check('tanpa akun LP', not exists (select 1 from jsonb_array_elements((:'ex'::jsonb)->'employees') x where x->>'nik' = 'LP-PK'));
select pg_temp.check('kode T kemarin untuk Budi', exists (select 1 from jsonb_array_elements((:'ex'::jsonb)->'days') x
  where x->>1 = 'ST001' and (x->>0)::date = local_today()-1 and x->>15 = 'T'));
select pg_temp.check('istirahat Budi hari ini', exists (select 1 from jsonb_array_elements((:'ex'::jsonb)->'days') x
  where x->>1 = 'ST001' and (x->>0)::date = local_today() and (x->>12)::int >= 75));
select pg_temp.check('log scan pintu', exists (select 1 from jsonb_array_elements((:'ex'::jsonb)->'logs') x where x->>5 = 'Istirahat kembali' and x->>6 = 'Tablet LP-PK'));
select pg_temp.check('izin + realisasi', exists (select 1 from jsonb_array_elements((:'ex'::jsonb)->'izin') x where x->>0 = 'PJ-' || lpad(:'dl2', 4, '0') and x->>11 is not null));
select pg_temp.check('filter bagian', jsonb_array_length(hr_export_absensi(local_today(), local_today(), array['Gudang'], null, 'Harian')->'employees') = 1);
select pg_temp.check('pratinjau per bagian', jsonb_array_length(hr_export_preview(local_today()-6, local_today())) >= 2
  and (select (x->>'hadir')::int >= 1 from jsonb_array_elements(hr_export_preview(local_today()-6, local_today())) x where x->>'department' = 'Kasir'));
select pg_temp.check('riwayat tercatat', jsonb_array_length(hr_export_history()) = 2 and hr_export_history()->0->'detail'->>'jenis' = 'Harian');
select pg_temp.login(1); select pg_temp.check('SM boleh', jsonb_array_length(hr_export_absensi(local_today(), local_today())->'days') > 0);
select pg_temp.check('profil SM can_export', (my_profile()->>'can_export')::boolean);
select pg_temp.login(3); select pg_temp.check('profil manager tanpa export', not (my_profile()->>'can_export')::boolean);
select pg_temp.login(3); select pg_temp.expect_fail($q$select hr_export_history()$q$);
reset request.jwt.claim.sub; set role anon;
select pg_temp.expect_fail($q$select lp_scan('x','absen')$q$);
reset role;
select 'SEMUA UJI PINTU LULUS';
