-- Tablet LP-PK: muat ulang penuh paksa tiap 10 menit (sebelumnya 2 menit) agar beban server turun.
-- Scan, izin, jadwal, dan data karyawan tetap langsung terlihat karena ikut mengubah etag.
-- Perubahan status yang bergantung jam juga tetap memicu muat ulang segera:
--   * shift mulai + toleransi terlewati (status "belum mulai" berubah),
--   * istirahat yang baru saja lewat batas.
CREATE OR REPLACE FUNCTION public.lp_version_(p_date date)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select md5(concat_ws('|',
    floor(extract(epoch from now()) / 600)::bigint,
    (select count(*) from shifts where start_time is not null
       and start_time + make_interval(mins => setting_int('grace_minutes', 5)) <= (now() at time zone 'Asia/Jakarta')::time),
    (select count(*) from door_exits where kind = 'istirahat' and back_at is null and work_date >= p_date - 1
       and minutes_between(out_at, now()) > setting_int('break_minutes', 60)),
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
$function$;
