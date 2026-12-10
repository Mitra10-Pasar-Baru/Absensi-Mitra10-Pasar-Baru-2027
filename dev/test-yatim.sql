-- Uji 0015 (login yatim). Jalankan SETELAH test.sql.
\set ON_ERROR_STOP 1
\pset tuples_only on
create or replace function pg_temp.check(label text, ok boolean) returns text language plpgsql as $$
begin if not ok then raise exception 'CHECK FAILED: %', label; end if; return 'ok ' || label; end $$;
create or replace function pg_temp.expect_fail(q text) returns text language plpgsql as $$
begin execute q; raise exception 'EXPECTED FAILURE DID NOT HAPPEN: %', q;
exception when others then if sqlerrm like 'EXPECTED%' then raise; end if; return 'ok ditolak: ' || sqlerrm; end $$;
reset role;
insert into employees(nik, name, role, department, activation_code, activation_expires) values ('YT1','Yatim','staff','Kasir','KODE1234', now() + interval '1 day');
insert into auth.users(id, email) values ('00000000-0000-0000-0000-0000000000a1', 'yt1@karyawan.mitra10pb.app');
-- login yang terhubung tidak boleh ikut terhapus
insert into auth.users(id, email) select '00000000-0000-0000-0000-0000000000a2', 'yt1@lain.example';
update employees set user_id = '00000000-0000-0000-0000-0000000000a2' where nik = (select nik from employees where user_id is null and nik <> 'YT1' limit 1);
set role anon;
select pg_temp.expect_fail($q$select reset_orphan_login('YT1','SALAH999')$q$);
select pg_temp.check('reset dengan kode sah', reset_orphan_login('YT1','kode1234'));
reset role;
select pg_temp.check('login yatim terhapus', not exists (select 1 from auth.users where id = '00000000-0000-0000-0000-0000000000a1'));
select pg_temp.check('login terhubung aman', exists (select 1 from auth.users where id = '00000000-0000-0000-0000-0000000000a2'));
