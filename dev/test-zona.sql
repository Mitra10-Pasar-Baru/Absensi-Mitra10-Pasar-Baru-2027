-- Uji 0013 (bagian Sales per zona). Jalankan SETELAH test.sql.
\set ON_ERROR_STOP 1
\pset tuples_only on
create or replace function pg_temp.as_uid(u text) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub',u,false) $$;
create or replace function pg_temp.check(label text, ok boolean) returns text language plpgsql as $$
begin if not ok then raise exception 'CHECK FAILED: %', label; end if; return 'ok ' || label; end $$;
reset role;
insert into employees(nik, name, role, department, zone) values
  ('SZ1','Sales Satu','staff','Sales','ZONA 1'), ('SZ2','Sales Dua','staff','Sales','ZONA 2'), ('SZ0','Sales Nol','staff','Sales',null);
select pg_temp.check('bagian()', bagian('Sales','ZONA 1') = 'Sales · ZONA 1' and bagian('Sales',' ') = 'Sales · tanpa zona' and bagian('Kasir','Cashier') = 'Kasir');
select pg_temp.as_uid('00000000-0000-0000-0000-000000000002');
select pg_temp.check('preview per zona', (select jsonb_agg(x->>'department') from jsonb_array_elements(hr_export_preview(current_date, current_date, array['Sales · ZONA 1'])) x) = '["Sales · ZONA 1"]');
select pg_temp.check('ekspor filter zona', (select bool_and(x->>'department' = 'Sales · tanpa zona') and bool_or(x->>'nik' = 'SZ0') and not bool_or(x->>'nik' = 'SZ1')
  from jsonb_array_elements(hr_export_absensi(current_date, current_date, array['Sales · tanpa zona'], null, 'Harian')->'employees') x));
select pg_temp.check('report_month berlabel zona', exists (select 1 from report_month(date_trunc('month', current_date)::date) where department = 'Sales · ZONA 2'));
