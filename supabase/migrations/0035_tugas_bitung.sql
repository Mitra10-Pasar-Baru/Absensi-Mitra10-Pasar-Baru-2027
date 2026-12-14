-- Kode jadwal "Tugas Bitung" (BTG): tidak scan di PSB, tidak dianggap alpa/terlambat, dihitung MASUK (hadir) di rekap & laporan.
alter table shifts add column if not exists present boolean not null default false;
comment on column shifts.present is 'Hari tugas di luar toko: dihitung hadir walau tanpa scan (tanpa jam shift, tanpa notifikasi telat).';
insert into shifts (code, name, start_time, end_time, is_work, present) values ('BTG', 'Tugas Bitung', null, null, false, true)
  on conflict (code) do update set name = excluded.name, is_work = false, present = true;

-- Ganti teks di definisi fungsi; gagal bila pola tidak ditemukan (agar tidak diam-diam terlewat).
create or replace function pg_temp.patch_fn(p_sig text, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_sig::regprocedure);
begin
  if position(p_old in d) = 0 then raise exception 'Pola tidak ditemukan di %: %', p_sig, left(p_old, 80); end if;
  execute replace(d, p_old, p_new);
end $$;

-- Rekap bulanan (Laporan HR/SM): hari kerja + hadir menghitung hari tugas.
select pg_temp.patch_fn('report_month(date)',
  'select s.employee_id, s.work_date, s.shift_code, sh.is_work',
  'select s.employee_id, s.work_date, s.shift_code, sh.is_work, sh.present');
select pg_temp.patch_fn('report_month(date)',
  '(select count(*) from days d where d.employee_id = e.id and d.is_work)::int,
    (select count(*) from att a where a.employee_id = e.id and a.check_in is not null)::int,',
  '(select count(*) from days d where d.employee_id = e.id and (d.is_work or d.present))::int,
    ((select count(*) from att a where a.employee_id = e.id and a.check_in is not null)
      + (select count(*) from days d where d.employee_id = e.id and d.present and d.work_date <= local_today()
           and not exists (select 1 from att a where a.employee_id = e.id and a.work_date = d.work_date and a.check_in is not null)))::int,');

-- Rekap pribadi di Beranda.
select pg_temp.patch_fn('my_month(date)', 'select s.work_date, s.shift_code, sh.is_work from', 'select s.work_date, s.shift_code, sh.is_work, sh.present from');
select pg_temp.patch_fn('my_month(date)', '''hari_kerja'', (select count(*) from days where is_work),', '''hari_kerja'', (select count(*) from days where is_work or present),');
select pg_temp.patch_fn('my_month(date)', '''hadir'', (select count(*) from att where check_in is not null),',
  '''hadir'', (select count(*) from att where check_in is not null)
               + (select count(*) from days d where d.present and d.work_date <= local_today()
                    and not exists (select 1 from att a where a.work_date = d.work_date and a.check_in is not null)),');

-- Excel tarik data: kode H (hadir) dengan nama shift "Tugas Bitung".
select pg_temp.patch_fn('hr_export_absensi(date,date,text[],uuid,text)', 's.is_work, s.start_time st', 's.is_work, coalesce(s.present, false) present, s.start_time st');
select pg_temp.patch_fn('hr_export_absensi(date,date,text[],uuid,text)', 'when not b.is_work then', 'when b.present then ''H''
        when not b.is_work then');

-- Pratinjau tarik data.
select pg_temp.patch_fn((select oid::regprocedure::text from pg_proc where proname = 'hr_export_preview' and pronamespace = 'public'::regnamespace),
  'where sc.employee_id = e.id and s.is_work and sc.work_date between p_from and p_to)),',
  'where sc.employee_id = e.id and (s.is_work or s.present) and sc.work_date between p_from and p_to)),');
select pg_temp.patch_fn((select oid::regprocedure::text from pg_proc where proname = 'hr_export_preview' and pronamespace = 'public'::regnamespace),
  '''hadir'', sum((select count(*) from attendance a where a.employee_id = e.id and a.check_in is not null and a.work_date between p_from and p_to)),',
  '''hadir'', sum((select count(*) from attendance a where a.employee_id = e.id and a.check_in is not null and a.work_date between p_from and p_to)
                   + (select count(*) from schedules sc join shifts s on s.code = sc.shift_code
                       where sc.employee_id = e.id and s.present and sc.work_date between p_from and least(p_to, v_today)
                         and not exists (select 1 from attendance a where a.employee_id = e.id and a.work_date = sc.work_date and a.check_in is not null))),');

-- Ringkasan harian: hari tugas masuk hitungan "dinas luar", bukan "libur".
select pg_temp.patch_fn('daily_summary_(uuid,text,timestamp with time zone)',
  '''dinas_luar'', (select count(*) from r where cat = ''dinas_luar''),',
  '''dinas_luar'', (select count(*) from r where cat = ''dinas_luar'') + coalesce((select sum(c) from ex where shift_code in (select code from shifts where present)), 0),');
select pg_temp.patch_fn('daily_summary_(uuid,text,timestamp with time zone)',
  '''libur'', coalesce((select sum(c) from ex where shift_code not in (''C'',''SK'',''I'')), 0)),',
  '''libur'', coalesce((select sum(c) from ex where shift_code not in (''C'',''SK'',''I'') and shift_code not in (select code from shifts where present)), 0)),');

-- Jadwal Ratna Rahayu (HR Rep Area) Desember 2026: hari di Bitung = BTG.
update schedules set shift_code = 'BTG', updated_at = now()
 where employee_id = (select id from employees where nik = '029689')
   and work_date in (select make_date(2026, 12, d) from unnest(array[3,4,5,10,11,12,16,18,19,24,26,31]) d);
