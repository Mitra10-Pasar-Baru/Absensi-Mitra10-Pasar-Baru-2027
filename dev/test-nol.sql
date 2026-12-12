\set ON_ERROR_STOP 1
create or replace function pg_temp.check(t text, ok boolean) returns void language plpgsql as $$
begin if not coalesce(ok,false) then raise exception 'CHECK FAILED: %', t; end if; raise notice 'ok %', t; end $$;
reset role;
update employees set nik = '12345' where name = 'Sari Wulandari';
select pg_temp.check('QR 012345 dikenali', (select name from emp_by_qr('012345')) = 'Sari Wulandari');
select pg_temp.check('QR 12345 tetap', (select name from emp_by_qr('12345')) = 'Sari Wulandari');
select pg_temp.check('QR 0012345 dikenali', (select name from emp_by_qr('0012345')) = 'Sari Wulandari');
select pg_temp.check('QR 1234 tidak', not exists (select 1 from emp_by_qr('1234')));
select pg_temp.check('QR 000 tidak', not exists (select 1 from emp_by_qr('000')));
set role anon;
select pg_temp.check('daftar: NIK 012345 dianggap terdaftar', reg_check('012345')->>'state' = 'terdaftar');
reset role;
-- scan tablet dengan QR 012345 → masuk
select set_config('role','authenticated',false), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000aa',false);
select lp_scan_at('012345', 'absen', null, null, 'uji-nol-1')->>'status' as st \gset
reset role;
select pg_temp.check('scan 012345 tercatat', :'st' <> 'tidak_dikenal');
select 'UJI NIK NOL LULUS';
