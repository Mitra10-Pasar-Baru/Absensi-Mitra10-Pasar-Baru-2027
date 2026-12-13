\set ON_ERROR_STOP 1
create or replace function pg_temp.check(t text, ok boolean) returns void language plpgsql as $$
begin if not coalesce(ok,false) then raise exception 'CHECK FAILED: %', t; end if; raise notice 'ok %', t; end $$;
create or replace function pg_temp.login(u text) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000'||u,false) $$;
create or replace function pg_temp.fails(q text, pat text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return sqlerrm ilike '%'||pat||'%'; end $$;
reset role;
select id as budi from employees where name = 'Budi Santoso' \gset
select id as dewi from employees where name = 'Dewi Lestari' \gset
select pg_temp.login('aa'); select lp_scan_at('S12345-0000000001', 'absen', null, now() - interval '10 minutes', 'uji-kartu-1');
-- staff tidak boleh
select pg_temp.login('05');
select pg_temp.check('staff tidak boleh lihat kartu', pg_temp.fails($$select unknown_cards(7)$$, 'Hanya HR'));
-- HR menghubungkan
select pg_temp.login('02');
select pg_temp.check('kartu tak dikenal tampil', exists (select 1 from jsonb_array_elements(unknown_cards(7)) x where x->>'code' = 'S12345-0000000001'));
select card_link('S12345-0000000001', :'budi');
reset role;
select pg_temp.check('kartu dikenali', (select name from emp_by_qr('s12345-0000000001')) = 'Budi Santoso');
select pg_temp.check('scan pagi masuk', exists (select 1 from attendance where employee_id = :'budi' and work_date = local_today() and check_in is not null));
select pg_temp.login('02');
select pg_temp.check('hilang dari daftar', not exists (select 1 from jsonb_array_elements(unknown_cards(7)) x where x->>'code' = 'S12345-0000000001'));
select pg_temp.check('kode dipakai orang lain ditolak', pg_temp.fails(format($$select card_link('S12345-0000000001', '%s')$$, :'dewi'), 'sudah dipakai'));
select pg_temp.check('kode rusak ditolak', pg_temp.fails(format($$select card_link('3.6E+15', '%s')$$, :'dewi'), 'tidak valid'));
-- tablet: snapshot berisi hash kode kartu
reset role;
select pg_temp.login('aa');
select pg_temp.check('snapshot hc', exists (select 1 from jsonb_array_elements(lp_snapshot()->'employees') e where e->>'hc' is not null));
select pg_temp.check('scan kartu kini masuk', lp_scan_at('S12345-0000000001', 'absen', null, null, 'uji-kartu-2')->>'status' <> 'tidak_dikenal');
-- pendaftaran dengan kode kartu → dihubungkan ke karyawan lama
reset role;
set role anon;
select reg_submit(jsonb_build_object('nik','S99999-0000000002','name','Sari W','department','Kasir','role','staff','supervisor_id', :'dewi'))->>'token' as tk \gset
reset role; select id as rid from emp_registrations where token = :'tk' \gset
select id as sari from employees where name = 'Sari Wulandari' \gset
select count(*) as n0 from employees \gset
select pg_temp.login('02');
select pg_temp.check('kandidat nama mirip', jsonb_array_length(reg_get(:'rid')->'similar') >= 1);
select reg_decide(:'rid', true, null, jsonb_build_object('link_emp', :'sari'));
reset role;
select pg_temp.check('tidak membuat karyawan baru', (select count(*) from employees) = :n0);
select pg_temp.check('kode kartu tersimpan', (select card_code from employees where id = :'sari') = 'S99999-0000000002');
set role anon;
select pg_temp.check('status: QR karyawan lama', reg_status(:'tk')->>'status' = 'approved' and reg_status(:'tk')->>'qr' is not null);
reset role;
select 'UJI KODE KARTU LULUS';
