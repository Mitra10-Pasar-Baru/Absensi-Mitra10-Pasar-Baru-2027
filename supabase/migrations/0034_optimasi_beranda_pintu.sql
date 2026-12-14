-- Optimasi 1: Beranda hanya menghitung rekap bulan untuk diri sendiri (bukan seluruh toko).
create or replace function my_month(p_month date) returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (select my_emp_id() id),
  days as (select s.work_date, s.shift_code, sh.is_work from schedules s join shifts sh on sh.code = s.shift_code, me
            where s.employee_id = me.id and s.work_date >= p_month and s.work_date < (p_month + interval '1 month')::date),
  att as (select a.* from attendance a, me
           where a.employee_id = me.id and a.work_date >= p_month and a.work_date < (p_month + interval '1 month')::date)
  select jsonb_build_object(
    'hari_kerja', (select count(*) from days where is_work),
    'hadir', (select count(*) from att where check_in is not null),
    'telat', (select count(*) from att where late_minutes > 0),
    'telat_menit', (select coalesce(sum(late_minutes), 0) from att),
    'pulang_cepat', (select count(*) from att where early_minutes > 0),
    'cuti', (select count(*) from days where shift_code = 'C'),
    'sakit', (select count(*) from days where shift_code = 'SK'),
    'izin', (select count(*) from days where shift_code = 'I'),
    'alpa', (select count(*) from days d where d.is_work and d.work_date < local_today()
               and not exists (select 1 from att a where a.work_date = d.work_date and a.check_in is not null)))
$$;
revoke execute on function my_month(date) from public, anon;
grant execute on function my_month(date) to authenticated;

-- Optimasi 2 & 3: tablet pintu cukup 1 permintaan berkala. Penanda versi murah; data penuh hanya dihitung
-- bila ada perubahan (scan, absen, istirahat, jadwal, karyawan, izin, pengaturan) atau tiap 2 menit (status berbasis jam).
create or replace function lp_version_(p_date date) returns text
language sql stable security definer set search_path = public as $$
  select md5(concat_ws('|',
    floor(extract(epoch from now()) / 120)::bigint,
    (select max(id) from scan_log where scanned_at > now() - interval '2 days'),
    (select md5(coalesce(string_agg(employee_id::text || coalesce(check_in::text, '') || coalesce(check_out::text, '') || coalesce(late_minutes, 0), ',' order by employee_id, work_date), ''))
       from attendance where work_date >= p_date - 1),
    (select count(*) || ':' || count(back_at) || ':' || coalesce(max(id), 0) from door_exits where work_date >= p_date - 1),
    (select md5(coalesce(string_agg(employee_id::text || shift_code, ',' order by employee_id, work_date), '')) from schedules where work_date between p_date - 1 and p_date + 1),
    (select md5(coalesce(string_agg(id::text || nik || coalesce(card_code, '') || coalesce(department, '') || coalesce(zone, '') || active::text || name
                 || coalesce(supervisor_id::text, '') || role::text, ',' order by id), '')) from employees),
    (select md5(coalesce(string_agg(id::text || status::text, ',' order by id), '')) from requests where date_to >= p_date - 1 and date_from <= p_date + 1),
    (select md5(coalesce(string_agg(id::text || status || coalesce(door_ack_at::text, '') || out_unapproved::text, ',' order by id), '')) from pulang_requests where work_date >= p_date - 1),
    (select md5(string_agg(key || value, ',' order by key)) from settings)))
$$;
revoke execute on function lp_version_(date) from public, anon, authenticated;

create or replace function lp_poll(p_etag text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_today date := local_today(); v text;
begin
  if not is_lp() then raise exception 'Hanya akun LP-PK'; end if;
  v := lp_version_(v_today);
  if p_etag is not null and p_etag = v then
    return jsonb_build_object('same', true, 'now', now(), 'etag', v);
  end if;
  return jsonb_build_object('same', false, 'now', now(), 'etag', v, 'today', v_today,
    'snap', lp_snapshot() || jsonb_build_object('etag', v),
    'rekap', lp_rekap(v_today, null),
    'exits', lp_exits(v_today, null),
    'recent', lp_recent_scans(8),
    'flags', lp_pulang_flags(v_today));
end $$;
revoke execute on function lp_poll(text) from public, anon;
grant execute on function lp_poll(text) to authenticated;
