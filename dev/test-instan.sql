-- Uji 0011 (scan instan + antrian). Jalankan SETELAH test.sql, test-lp.sql, test-pintu.sql.
\set ON_ERROR_STOP 1
\pset tuples_only on
create or replace function pg_temp.as_uid(u text) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub',u,false) $$;
create or replace function pg_temp.lp() returns void language sql as $$ select pg_temp.as_uid('00000000-0000-0000-0000-0000000000aa') $$;
create or replace function pg_temp.expect_fail(q text) returns text language plpgsql as $$
begin execute q; raise exception 'EXPECTED FAILURE DID NOT HAPPEN: %', q;
exception when others then if sqlerrm like 'EXPECTED%' then raise; end if; return 'ok ditolak: ' || sqlerrm; end $$;
create or replace function pg_temp.check(label text, ok boolean) returns text language plpgsql as $$
begin if not ok then raise exception 'CHECK FAILED: %', label; end if; return 'ok ' || label; end $$;

reset role;
select qr_token as qr_joko from employees where nik='ST003' \gset
select qr_token as qr_sari from employees where nik='ST002' \gset
select encode(extensions.digest(:'qr_joko', 'sha256'), 'hex') as h_joko \gset

select pg_temp.as_uid('00000000-0000-0000-0000-000000000001');
select pg_temp.expect_fail($q$select lp_snapshot()$q$);

select pg_temp.lp();
select lp_snapshot() as snap \gset
select pg_temp.check('snapshot memuat hash QR, bukan QR', position(:'qr_joko' in :'snap') = 0
  and exists (select 1 from jsonb_array_elements((:'snap'::jsonb)->'employees') e where e->>'h' = :'h_joko'));
select pg_temp.check('snapshot tanpa akun LP', not exists (select 1 from jsonb_array_elements((:'snap'::jsonb)->'employees') e where e->>'nik' = 'LP-PK'));
select pg_temp.check('snapshot: Budi sedang dinas luar dengan izin disetujui', exists (select 1 from jsonb_array_elements((:'snap'::jsonb)->'employees') e
  where e->>'nik' = 'ST001' and e->'open'->'dinas_luar'->'req'->>'status' = 'approved'));
select pg_temp.check('snapshot: Sari keluar, izin menunggu', exists (select 1 from jsonb_array_elements((:'snap'::jsonb)->'employees') e
  where e->>'nik' = 'ST002' and e->'open'->'dinas_luar'->'req'->>'status' = 'pending'));
select pg_temp.check('snapshot: pengaturan', ((:'snap'::jsonb)->>'break')::int = 60 and (:'snap'::jsonb)->>'now' is not null);

-- Antrian: scan istirahat Joko 30 menit lalu (keluar) dan 5 menit lalu (kembali), dikirim belakangan
select lp_scan_at(:'qr_joko', 'istirahat', null, now() - interval '30 minutes', 'c-1') as a \gset

select pg_temp.check('kirim ulang tidak ganda', lp_scan_at(:'qr_joko', 'istirahat', null, now() - interval '30 minutes', 'c-1')->>'already_saved' = 'true');
select lp_scan_at(:'qr_joko', 'istirahat', null, now() - interval '5 minutes', 'c-2') as b \gset
select pg_temp.check('kembali dengan durasi dari jam asli', (:'b'::jsonb)->>'kind' = 'istirahat_kembali' and ((:'b'::jsonb)->>'minutes')::int = 25);

-- Absen lewat antrian, tercatat dengan client_id
select lp_scan_at(:'qr_joko', 'absen', null, now() - interval '20 minutes', 'c-3') as c \gset
select pg_temp.check('absen dari antrian', (:'c'::jsonb)->>'status' = 'ok');
select pg_temp.check('absen kirim ulang', lp_scan_at(:'qr_joko', 'absen', null, now() - interval '20 minutes', 'c-3')->>'already_saved' = 'true');
select pg_temp.expect_fail(format($q$select lp_scan_at(%L, 'absen', null, now() - interval '4 days', 'c-4')$q$, :'qr_joko'));
select pg_temp.check('QR asing lewat antrian', (lp_scan_at('garbage', 'absen', null, now() + interval '1 day', 'c-5')->>'status') = 'tidak_dikenal');
-- lp_scan lama tetap jalan
select pg_temp.check('lp_scan lama', lp_scan(:'qr_sari', 'istirahat')->>'kind' = 'istirahat_keluar');
reset role;
select pg_temp.check('jam scan asli dipakai', (select scanned_at between now() - interval '31 minutes' and now() - interval '29 minutes' from scan_log where client_id = 'c-1'));
select pg_temp.check('satu baris per ID scan', (select count(*) from scan_log where client_id in ('c-1','c-3')) = 2);
select pg_temp.check('door_exits pakai jam asli', (select minutes_between(out_at, back_at) = 25 from door_exits
  where employee_id = (select id from employees where nik='ST003') and kind = 'istirahat' order by id desc limit 1));
select pg_temp.check('jam di masa depan dipotong', (select scanned_at <= now() + interval '1 minute' from scan_log where client_id = 'c-5'));
select pg_temp.check('QR NIK dikenali', lp_scan_at('st003', 'dinas_luar', null, now(), 'c-nik')->>'status' <> 'tidak_dikenal');
select pg_temp.check('snapshot punya hash NIK', (select bool_and(x ? 'hn') from jsonb_array_elements(lp_snapshot()->'employees') x));
select pg_temp.check('NIK asing tetap tidak dikenal', lp_scan_at('NIK-TIDAK-ADA', 'absen', null, now(), 'c-x')->>'status' = 'tidak_dikenal');
select 'SEMUA UJI INSTAN LULUS';
