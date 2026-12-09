-- Uji 0012 (shift Lembur). Jalankan SETELAH test.sql.
\set ON_ERROR_STOP 1
\pset tuples_only on
create or replace function pg_temp.as_uid(u text) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub',u,false) $$;
create or replace function pg_temp.expect_fail(q text) returns text language plpgsql as $$
begin execute q; raise exception 'EXPECTED FAILURE DID NOT HAPPEN: %', q;
exception when others then if sqlerrm like 'EXPECTED%' then raise; end if; return 'ok ditolak: ' || sqlerrm; end $$;
create or replace function pg_temp.check(label text, ok boolean) returns text language plpgsql as $$
begin if not ok then raise exception 'CHECK FAILED: %', label; end if; return 'ok ' || label; end $$;

reset role;
select pg_temp.check('shift LB ada', exists (select 1 from shifts where code='LB' and is_work));
select pg_temp.as_uid('00000000-0000-0000-0000-000000000006');
select pg_temp.expect_fail($q$select set_overtime_shift('17:00','21:00')$q$);
select pg_temp.as_uid('00000000-0000-0000-0000-000000000004');
select set_overtime_shift('17:00','21:00');
select pg_temp.expect_fail($q$select set_overtime_shift('17:00','17:00')$q$);
update shifts set start_time='01:00' where code in ('LB','P'); -- RLS: TL tidak bisa, 0 baris
reset role;
select pg_temp.check('TL mengubah jam lembur', start_time='17:00' and end_time='21:00') from shifts where code='LB';
select pg_temp.check('TL tidak bisa ubah shift lain langsung', start_time='07:00') from shifts where code='P';
select pg_temp.as_uid('00000000-0000-0000-0000-000000000002');
select set_overtime_shift('22:00','02:00');
reset role;
select pg_temp.check('HR: lembur lewat tengah malam', start_time='22:00' and end_time='02:00') from shifts where code='LB';
select pg_temp.check('tercatat di audit', (select count(*) from audit_log where action='Mengubah jam shift Lembur') = 2);
