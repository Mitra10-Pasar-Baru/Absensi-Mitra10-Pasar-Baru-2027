-- 0013: "Bagian" Sales dipecah per zona di semua rekap, filter, dan ekspor
-- (permintaan Erik, 9 Des 2026). Data department karyawan TIDAK diubah; hanya cara
-- menampilkan dan memfilter: Sales -> "Sales · ZONA 1" dst, tanpa zona -> "Sales · tanpa zona".
-- Aturan atasan Team Leader (team_ids, decide_as) tetap memakai department asli.
create or replace function bagian(p_dept text, p_zone text) returns text
language sql immutable as $$
  select case when p_dept = 'Sales' then 'Sales · ' || coalesce(nullif(trim(p_zone), ''), 'tanpa zona') else p_dept end $$;
grant execute on function bagian(text, text) to authenticated;

CREATE OR REPLACE FUNCTION public.report_month(p_month date)
 RETURNS TABLE(employee_id uuid, nik text, name text, role text, department text, hari_kerja integer, hadir integer, telat integer, telat_menit integer, pulang_cepat integer, tidak_absen_pulang integer, cuti integer, sakit integer, izin integer, alpa integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with emp as (
    select e.* from employees e where e.id in (select visible_emp_ids()) and e.active
  ), days as (
    select s.employee_id, s.work_date, s.shift_code, sh.is_work
      from schedules s join shifts sh on sh.code = s.shift_code
     where s.work_date >= p_month and s.work_date < (p_month + interval '1 month')::date
  ), att as (
    select a.* from attendance a
     where a.work_date >= p_month and a.work_date < (p_month + interval '1 month')::date
  )
  select e.id, e.nik, e.name, role_label(e.role), bagian(e.department, e.zone),
    (select count(*) from days d where d.employee_id = e.id and d.is_work)::int,
    (select count(*) from att a where a.employee_id = e.id and a.check_in is not null)::int,
    (select count(*) from att a where a.employee_id = e.id and a.late_minutes > 0)::int,
    (select coalesce(sum(a.late_minutes), 0) from att a where a.employee_id = e.id)::int,
    (select count(*) from att a where a.employee_id = e.id and a.early_minutes > 0)::int,
    (select count(*) from att a where a.employee_id = e.id and a.check_in is not null and a.check_out is null and a.work_date < local_today())::int,
    (select count(*) from days d where d.employee_id = e.id and d.shift_code = 'C')::int,
    (select count(*) from days d where d.employee_id = e.id and d.shift_code = 'SK')::int,
    (select count(*) from days d where d.employee_id = e.id and d.shift_code = 'I')::int,
    (select count(*) from days d where d.employee_id = e.id and d.is_work and d.work_date < local_today()
       and not exists (select 1 from att a where a.employee_id = e.id and a.work_date = d.work_date and a.check_in is not null))::int
  from emp e order by e.name
$function$;

CREATE OR REPLACE FUNCTION public.lp_rekap(p_date date DEFAULT NULL::date, p_dept text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d date := coalesce(p_date, local_today());
begin
  perform lp_check();
  return coalesce((
    select jsonb_agg(x order by x->>'department', x->>'name') from (
      select jsonb_build_object(
        'id', e.id, 'nik', e.nik, 'name', e.name, 'department', bagian(e.department, e.zone), 'role_label', role_label(e.role),
        'shift', sc.shift_code, 'shift_name', sh.name, 'is_work', sh.is_work, 'start', w.t_start, 'end', w.t_end,
        'check_in', a.check_in, 'check_out', a.check_out, 'late', coalesce(a.late_minutes, 0),
        'early', coalesce(a.early_minutes, 0), 'source', a.source,
        'status', st.status,
        'approval', case when rq.ok then 'disetujui' when rq.wait then 'menunggu' when rq.no then 'ditolak' else 'belum_ada' end,
        'requests', coalesce(rq.list, '[]')
      ) x
      from employees e
      left join schedules sc on sc.employee_id = e.id and sc.work_date = d
      left join shifts sh on sh.code = sc.shift_code
      left join lateral shift_window(e.id, d) w on true
      left join attendance a on a.employee_id = e.id and a.work_date = d
      left join lateral (
        select jsonb_agg(jsonb_build_object(
                 'code', 'PJ-' || lpad(r.id::text, 4, '0'), 'type', r.type, 'status', r.status, 'reason', r.reason,
                 'new_shift', r.new_shift, 'corr_in', r.corr_in, 'corr_out', r.corr_out,
                 'approver', (select name from employees where id = r.approver_id),
                 'decider', (select name from employees where id = r.decided_by),
                 'decided_at', r.decided_at) order by r.created_at) list,
               bool_or(r.status = 'approved') ok, bool_or(r.status = 'pending') wait, bool_or(r.status = 'rejected') no
          from requests r
         where r.employee_id = e.id and d between r.date_from and r.date_to
           and r.status <> 'cancelled' and r.type::text not in ('pakai_hp', 'dinas_luar')
      ) rq on true
      cross join lateral (select case
          when sc.shift_code is null then case when a.check_in is not null then 'masuk_tanpa_jadwal' else 'tanpa_jadwal' end
          when sh.is_work then case
            when a.check_in is not null and coalesce(a.late_minutes, 0) > 0 then 'terlambat'
            when a.check_in is not null then 'sesuai'
            when w.t_start is not null and now() < w.t_start + make_interval(mins => setting_int('grace_minutes', 5)) then 'belum_mulai'
            else 'tidak_hadir' end
          else case when a.check_in is not null then 'masuk_saat_libur' else 'libur' end
        end as status) st
      where e.active and not e.lp_pintu and (p_dept is null or bagian(e.department, e.zone) = p_dept)
    ) t), '[]');
end $function$;

CREATE OR REPLACE FUNCTION public.lp_izin(p_date date DEFAULT NULL::date, p_type text DEFAULT NULL::text, p_dept text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d date := coalesce(p_date, local_today()); v_now time := (now() at time zone 'Asia/Jakarta')::time;
begin
  perform lp_check();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', r.id, 'code', 'PJ-' || lpad(r.id::text, 4, '0'), 'type', r.type, 'status', r.status,
        'nik', e.nik, 'name', e.name, 'department', bagian(e.department, e.zone), 'role_label', role_label(e.role),
        'start', r.corr_in, 'end', r.corr_out, 'reason', r.reason, 'created_at', r.created_at,
        'approver', (select name from employees where id = r.approver_id),
        'delegate', (select name from employees where id = r.delegate_id),
        'decider', (select name from employees where id = r.decided_by),
        'decided_at', r.decided_at, 'decided_via', r.decided_via, 'note', r.note,
        'phase', case when r.status <> 'approved' then null
                      when d < local_today() or (d = local_today() and v_now > r.corr_out) then 'selesai'
                      when d = local_today() and v_now >= r.corr_in then 'berlangsung'
                      else 'akan_datang' end
      ) order by r.corr_in, e.name)
      from requests r join employees e on e.id = r.employee_id
     where r.type::text in ('pakai_hp', 'dinas_luar') and (p_type is null or r.type::text = p_type)
       and r.date_from = d and r.status <> 'cancelled' and (p_dept is null or bagian(e.department, e.zone) = p_dept)), '[]');
end $function$;

CREATE OR REPLACE FUNCTION public.lp_exits(p_date date DEFAULT NULL::date, p_dept text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d date := coalesce(p_date, local_today()); v_lim int := setting_int('break_minutes', 60);
begin
  perform lp_check();
  return coalesce((
    select jsonb_agg(x order by (x->>'back_at') is not null, x->>'out_at' desc) from (
      select jsonb_build_object(
        'id', dx.id, 'kind', dx.kind, 'name', e.name, 'nik', e.nik, 'department', bagian(e.department, e.zone),
        'shift', sh.name, 'out_at', dx.out_at, 'back_at', dx.back_at,
        'minutes', minutes_between(dx.out_at, coalesce(dx.back_at, now())), 'limit', v_lim,
        'request', case when r.id is null then null else jsonb_build_object('code', 'PJ-' || lpad(r.id::text, 4, '0'),
                    'status', r.status, 'start', r.corr_in, 'end', r.corr_out, 'reason', r.reason, 'decider', (select name from employees where id = r.decided_by)) end,
        'status', case
          when dx.kind = 'istirahat' then
            case when minutes_between(dx.out_at, coalesce(dx.back_at, now())) > v_lim
                 then case when dx.back_at is null then 'istirahat_lewat' else 'kembali_lewat' end
                 else case when dx.back_at is null then 'istirahat' else 'kembali' end end
          when r.id is null or r.status <> 'approved' then case when dx.back_at is null then 'dinas_tanpa_izin' else 'kembali_tanpa_izin' end
          when ((coalesce(dx.back_at, now())) at time zone 'Asia/Jakarta')::time > r.corr_out
            then case when dx.back_at is null then 'dinas_lewat' else 'kembali_lewat_izin' end
          else case when dx.back_at is null then 'dinas_luar' else 'kembali_dinas' end end
      ) x
      from door_exits dx join employees e on e.id = dx.employee_id
      left join requests r on r.id = dx.request_id
      left join schedules sc on sc.employee_id = e.id and sc.work_date = dx.work_date
      left join shifts sh on sh.code = sc.shift_code
      where dx.work_date = d and (p_dept is null or bagian(e.department, e.zone) = p_dept)
    ) t), '[]');
end $function$;

CREATE OR REPLACE FUNCTION public.lp_recent_scans(p_limit integer DEFAULT 8)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform lp_check();
  return coalesce((select jsonb_agg(jsonb_build_object('time', s.scanned_at, 'kind', s.kind, 'note', s.note, 'name', e.name, 'department', bagian(e.department, e.zone))
                                    order by s.scanned_at desc)
    from (select * from scan_log where scanned_at >= at_local(local_today(), '00:00') and kind not in ('duplikat')
           order by scanned_at desc limit least(greatest(p_limit, 1), 30)) s
    left join employees e on e.id = s.employee_id), '[]');
end $function$;

CREATE OR REPLACE FUNCTION public.hr_export_preview(p_from date, p_to date, p_depts text[] DEFAULT NULL::text[], p_emp uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_today date := local_today(); v_lim int := setting_int('break_minutes', 60);
begin
  if not can_export() then raise exception 'Hanya HR dan Store Manager'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then return '[]'; end if;
  if p_depts is not null and cardinality(p_depts) = 0 then p_depts := null; end if;
  return coalesce((select jsonb_agg(x order by x->>'department') from (
    select jsonb_build_object('department', coalesce(bagian(e.department, e.zone), '-'), 'karyawan', count(distinct e.id),
      'terjadwal', sum((select count(*) from schedules sc join shifts s on s.code = sc.shift_code
                         where sc.employee_id = e.id and s.is_work and sc.work_date between p_from and p_to)),
      'hadir', sum((select count(*) from attendance a where a.employee_id = e.id and a.check_in is not null and a.work_date between p_from and p_to)),
      'terlambat', sum((select count(*) from attendance a where a.employee_id = e.id and a.late_minutes > 0 and a.work_date between p_from and p_to)),
      'tidak_hadir', sum((select count(*) from schedules sc join shifts s on s.code = sc.shift_code
                           where sc.employee_id = e.id and s.is_work and sc.work_date between p_from and least(p_to, v_today - 1)
                             and not exists (select 1 from attendance a where a.employee_id = e.id and a.work_date = sc.work_date and a.check_in is not null))),
      'istirahat_lewat', sum((select count(*) from door_exits d where d.employee_id = e.id and d.kind = 'istirahat' and d.work_date between p_from and p_to
                               and minutes_between(d.out_at, coalesce(d.back_at, d.out_at)) > v_lim)),
      'dinas_luar', sum((select count(*) from door_exits d where d.employee_id = e.id and d.kind = 'dinas_luar' and d.work_date between p_from and p_to))
    ) x
    from employees e
    where not e.lp_pintu and (p_depts is null or bagian(e.department, e.zone) = any(p_depts)) and (p_emp is null or e.id = p_emp)
      and (e.active or exists (select 1 from attendance a where a.employee_id = e.id and a.work_date between p_from and p_to))
    group by coalesce(bagian(e.department, e.zone), '-')) t), '[]');
end $function$;

CREATE OR REPLACE FUNCTION public.lp_scan_at(p_qr text, p_mode text, p_photo text DEFAULT NULL::text, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_client_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me uuid := my_emp_id(); v_emp employees; v_now timestamptz := coalesce(p_at, now()); v_today date;
  v_x door_exits; v_r requests; v_res jsonb; v_kind text; v_dir text; v_verdict text := 'ok'; v_min int; v_lim int;
  v_dup int := setting_int('duplicate_minutes', 2); w record; v_att attendance; v_note text;
begin
  if not is_lp() then raise exception 'Scan pintu hanya untuk akun LP-PK'; end if;
  if p_mode not in ('absen','istirahat','dinas_luar') then raise exception 'Pilih jenis scan'; end if;
  if p_photo is not null and (length(p_photo) > 300000 or p_photo not like 'data:image/%') then p_photo := null; end if;
  -- jam scan asli dari tablet (antrian offline); dijaga seperti kiosk_scan
  if v_now > now() + interval '5 minutes' then v_now := now(); end if;
  if v_now < now() - interval '3 days' then raise exception 'SCAN_KEDALUWARSA'; end if;
  v_today := (v_now at time zone 'Asia/Jakarta')::date;
  -- scan yang sama terkirim dua kali (mis. koneksi putus setelah tersimpan): tidak dicatat ulang
  if p_client_id is not null and exists (select 1 from scan_log where client_id = p_client_id) then
    return jsonb_build_object('status', 'duplikat', 'already_saved', true);
  end if;

  select * into v_emp from employees where qr_token = trim(p_qr);
  if v_emp.id is null or not v_emp.active or v_emp.lp_pintu then
    insert into scan_log(employee_id, scanned_at, kind, photo, raw, by_emp, client_id)
    values (case when v_emp.lp_pintu then null else v_emp.id end, v_now,
            case when v_emp.id is null or v_emp.lp_pintu then 'tidak_dikenal' else 'nonaktif' end, p_photo, left(p_qr, 120), v_me, p_client_id);
    return jsonb_build_object('status', case when v_emp.id is null or v_emp.lp_pintu then 'tidak_dikenal' else 'nonaktif' end, 'name', v_emp.name);
  end if;

  if p_mode = 'absen' then
    v_res := attendance_punch(v_emp.id, v_now, null, p_photo, v_me);
    if p_client_id is not null then
      update scan_log set client_id = p_client_id
       where id = (select id from scan_log where employee_id = v_emp.id and scanned_at = v_now and by_emp is not distinct from v_me
                    and client_id is null order by id desc limit 1);
    end if;
    v_kind := case when v_res->>'status' = 'duplikat' then 'duplikat' else v_res->>'kind' end;
    v_dir := v_kind;
  else
    -- scan ganda untuk mode ini
    if exists (select 1 from scan_log where employee_id = v_emp.id
                and kind like case when p_mode = 'istirahat' then 'istirahat_%' else 'dinas_%' end
                and scanned_at between v_now - make_interval(mins => v_dup) and v_now + make_interval(mins => v_dup)) then
      v_kind := 'duplikat'; v_dir := 'duplikat';
    else
      select * into v_x from door_exits
       where employee_id = v_emp.id and kind = p_mode and back_at is null and out_at <= v_now and out_at > v_now - interval '16 hours'
       order by out_at desc limit 1 for update;
      if v_x.id is not null then
        -- kembali
        update door_exits set back_at = v_now where id = v_x.id returning * into v_x;
        v_dir := 'kembali';
        v_min := minutes_between(v_x.out_at, v_now);
        if p_mode = 'istirahat' then
          v_lim := setting_int('break_minutes', 60);
          if v_min > v_lim then v_verdict := 'lewat_batas'; v_note := 'Istirahat ' || v_min || ' menit (batas ' || v_lim || ')'; end if;
        else
          select * into v_r from requests where id = v_x.request_id;
          if v_r.id is null or v_r.status <> 'approved' then v_verdict := 'tanpa_izin'; v_note := 'Dinas luar tanpa izin disetujui';
          elsif (v_now at time zone 'Asia/Jakarta')::time > v_r.corr_out then
            v_verdict := 'lewat_izin'; v_note := 'Kembali lewat jam izin ' || to_char(v_r.corr_out, 'HH24:MI');
          end if;
        end if;
      else
        -- keluar
        v_dir := 'keluar';
        if p_mode = 'dinas_luar' then
          select * into v_r from requests
           where employee_id = v_emp.id and type::text = 'dinas_luar' and date_from = v_today and status in ('approved','pending')
           order by (status = 'approved') desc,
                    abs(extract(epoch from ((v_now at time zone 'Asia/Jakarta')::time - corr_in))) limit 1;
          if v_r.id is null then v_verdict := 'tanpa_izin'; v_note := 'Dinas luar tanpa pengajuan';
          elsif v_r.status = 'pending' then v_verdict := 'menunggu_approval'; v_note := 'Izin dinas luar belum disetujui';
          end if;
        end if;
        insert into door_exits(employee_id, work_date, kind, out_at, request_id, scanned_by)
        values (v_emp.id, v_today, p_mode, v_now, v_r.id, v_me)
        returning * into v_x;
      end if;
      v_kind := case when p_mode = 'istirahat' then 'istirahat_' else 'dinas_' end || v_dir;
      insert into scan_log(employee_id, scanned_at, kind, photo, by_emp, note, client_id) values (v_emp.id, v_now, v_kind, p_photo, v_me, v_note, p_client_id);
    end if;
  end if;

  select * into w from shift_window(v_emp.id, v_today);
  select * into v_att from attendance where employee_id = v_emp.id and work_date = v_today;
  return jsonb_build_object(
    'status', case when v_kind = 'duplikat' then 'duplikat' else 'ok' end,
    'mode', p_mode, 'kind', v_kind, 'direction', v_dir, 'verdict', v_verdict, 'note', v_note,
    'time', v_now, 'name', v_emp.name, 'nik', v_emp.nik, 'department', bagian(v_emp.department, v_emp.zone), 'role_label', role_label(v_emp.role),
    'shift', w.shift_name, 'shift_start', w.t_start, 'shift_end', w.t_end,
    'check_in', v_att.check_in, 'check_out', v_att.check_out,
    'late_minutes', coalesce((v_res->>'late_minutes')::int, 0), 'early_minutes', coalesce((v_res->>'early_minutes')::int, 0),
    'minutes', v_min, 'out_at', v_x.out_at, 'izin', izin_today(v_emp.id, v_today),
    'request', case when v_r.id is null then null else jsonb_build_object('code', 'PJ-' || lpad(v_r.id::text, 4, '0'), 'status', v_r.status,
      'start', v_r.corr_in, 'end', v_r.corr_out, 'reason', v_r.reason,
      'decider', (select name from employees where id = v_r.decided_by), 'approver', (select name from employees where id = v_r.approver_id)) end
  );
end $function$;

CREATE OR REPLACE FUNCTION public.lp_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_today date := local_today();
begin
  if not is_lp() then raise exception 'Hanya akun LP-PK'; end if;
  return jsonb_build_object(
    'now', now(), 'today', v_today,
    'grace', setting_int('grace_minutes', 5), 'dup', setting_int('duplicate_minutes', 2), 'break', setting_int('break_minutes', 60),
    'employees', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'h', encode(extensions.digest(e.qr_token, 'sha256'), 'hex'),
        'name', e.name, 'nik', e.nik, 'department', bagian(e.department, e.zone), 'role_label', role_label(e.role),
        'shift', w.shift_name, 'shift_start', w.t_start, 'shift_end', w.t_end, 'is_work', w.is_work,
        'att', (select jsonb_build_object('work_date', a.work_date, 'in', a.check_in, 'out', a.check_out, 'late', a.late_minutes)
                  from attendance a where a.employee_id = e.id and a.check_in is not null
                   and (a.work_date = v_today or (a.check_out is null and a.check_in > now() - interval '16 hours'))
                 order by (a.check_out is null) desc, a.check_in desc limit 1),
        'open', (select coalesce(jsonb_object_agg(x.kind, jsonb_build_object('out_at', x.out_at,
                   'req', (select jsonb_build_object('status', r.status, 'start', r.corr_in, 'end', r.corr_out) from requests r where r.id = x.request_id))), '{}')
                   from (select distinct on (kind) * from door_exits
                          where employee_id = e.id and back_at is null and out_at > now() - interval '16 hours'
                          order by kind, out_at desc) x),
        'last', (select jsonb_object_agg(k, t) from (
                   select case when kind in ('masuk','pulang') then 'absen' when kind like 'istirahat_%' then 'istirahat' else 'dinas_luar' end k,
                          max(scanned_at) t
                     from scan_log where employee_id = e.id and scanned_at > now() - interval '1 hour'
                      and kind in ('masuk','pulang','istirahat_keluar','istirahat_kembali','dinas_keluar','dinas_kembali')
                    group by 1) l),
        'izin', izin_today(e.id, v_today)
      )) from employees e left join lateral shift_window(e.id, v_today) w on true
      where e.active and not e.lp_pintu), '[]')
  );
end $function$;

CREATE OR REPLACE FUNCTION public.hr_export_absensi(p_from date, p_to date, p_depts text[] DEFAULT NULL::text[], p_emp uuid DEFAULT NULL::uuid, p_jenis text DEFAULT 'Periode'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_today date := local_today(); v_lim int := setting_int('break_minutes', 60); v_out jsonb;
begin
  if not can_export() then raise exception 'Tarik data absensi hanya untuk HR dan Store Manager'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Periode tidak valid'; end if;
  if p_to - p_from > 366 then raise exception 'Maksimal 12 bulan per tarikan'; end if;
  if p_depts is not null and cardinality(p_depts) = 0 then p_depts := null; end if;

  with emp as (
    select e.id, e.nik, e.name, e.role, bagian(e.department, e.zone) as department from employees e
     where not e.lp_pintu and (p_depts is null or bagian(e.department, e.zone) = any(p_depts)) and (p_emp is null or e.id = p_emp)
       and (e.active or exists (select 1 from attendance a where a.employee_id = e.id and a.work_date between p_from and p_to))
  ), days as (select generate_series(p_from, p_to, interval '1 day')::date d),
  base as (
    select e.id, e.nik, e.name, e.department, role_label(e.role) jab, dd.d,
           sc.shift_code sh, s.name sh_name, s.is_work, s.start_time st, s.end_time en,
           a.check_in, a.check_out, a.late_minutes, a.early_minutes, a.source,
           br.first_out, br.last_back, br.total_min, br.n br_n,
           dl.n dl_n, dl.tanpa dl_tanpa, hp.n hp_n,
           rq.ok, rq.wait, rq.no, rq.ket, rq.by_ok, rq.by_wait
      from emp e cross join days dd
      left join schedules sc on sc.employee_id = e.id and sc.work_date = dd.d
      left join shifts s on s.code = sc.shift_code
      left join attendance a on a.employee_id = e.id and a.work_date = dd.d
      left join lateral (select min(out_at) first_out, max(back_at) last_back, count(*) n,
                                sum(minutes_between(out_at, coalesce(back_at, out_at)))::int total_min
                           from door_exits where employee_id = e.id and work_date = dd.d and kind = 'istirahat') br on true
      left join lateral (select count(*) n, count(*) filter (where r2.id is null or r2.status <> 'approved') tanpa
                           from door_exits x2 left join requests r2 on r2.id = x2.request_id
                          where x2.employee_id = e.id and x2.work_date = dd.d and x2.kind = 'dinas_luar') dl on true
      left join lateral (select count(*) n from requests where employee_id = e.id and date_from = dd.d and type::text = 'pakai_hp' and status = 'approved') hp on true
      left join lateral (select bool_or(r.status = 'approved') ok, bool_or(r.status = 'pending') wait, bool_or(r.status = 'rejected') no,
                                string_agg('PJ-' || lpad(r.id::text, 4, '0') || ' ' || r.type::text || ': ' || r.reason, '; ' order by r.id) ket,
                                max((select name from employees where id = r.decided_by)) filter (where r.status = 'approved') by_ok,
                                max((select name from employees where id = r.approver_id)) filter (where r.status = 'pending') by_wait
                           from requests r where r.employee_id = e.id and dd.d between r.date_from and r.date_to
                            and r.status <> 'cancelled' and r.type::text not in ('pakai_hp','dinas_luar')) rq on true
  ), coded as (
    select b.*, case
        when b.sh is null then case when b.check_in is not null then 'M' else '-' end
        when b.sh = 'C' then 'C' when b.sh = 'SK' then 'S' when b.sh = 'I' then 'I'
        when not b.is_work then case when b.check_in is not null then 'M' else 'L' end
        when b.check_in is not null then case when coalesce(b.late_minutes, 0) > 0 then 'T' else 'H' end
        when b.d > v_today or (b.d = v_today and now() < at_local(b.d, b.st)) then ''
        else 'A' end code
      from base b
  )
  select jsonb_build_object(
    'jenis', p_jenis, 'from', p_from, 'to', p_to, 'depts', coalesce(to_jsonb(p_depts), '[]'),
    'emp', (select name from employees where id = p_emp),
    'by', (select name from employees where user_id = auth.uid()), 'at', now(),
    'grace', setting_int('grace_minutes', 5), 'break', v_lim,
    'employees', (select coalesce(jsonb_agg(jsonb_build_object('nik', nik, 'name', name, 'department', department, 'jab', role_label(role))
                    order by department, name), '[]') from emp),
    'days', (select coalesce(jsonb_agg(jsonb_build_array(
        c.d, c.nik, c.name, c.department, c.jab, coalesce(c.sh_name, '-'), c.st, c.en,
        to_char(c.check_in at time zone 'Asia/Jakarta', 'HH24:MI'), to_char(c.check_out at time zone 'Asia/Jakarta', 'HH24:MI'),
        to_char(c.first_out at time zone 'Asia/Jakarta', 'HH24:MI'), to_char(c.last_back at time zone 'Asia/Jakarta', 'HH24:MI'),
        c.total_min, coalesce(c.dl_n, 0), coalesce(c.hp_n, 0), c.code,
        case when c.code in ('C','S','I') then 'Disetujui' || coalesce(' ' || c.by_ok, '')
             when c.code in ('A','T','M') then case when c.ok then 'Disetujui' || coalesce(' ' || c.by_ok, '')
                                                    when c.wait then 'Menunggu' || coalesce(' ' || c.by_wait, '')
                                                    when c.no then 'Ditolak' else 'Belum ada' end
             else '-' end,
        concat_ws('; ', c.ket, case when c.dl_tanpa > 0 then 'Dinas luar tanpa izin' end,
                  case when c.source = 'koreksi' then 'Absen hasil koreksi' end)
      ) order by c.d, c.department, c.name), '[]') from coded c),
    'logs', (select coalesce(jsonb_agg(jsonb_build_array(
        (s.scanned_at at time zone 'Asia/Jakarta')::date, to_char(s.scanned_at at time zone 'Asia/Jakarta', 'HH24:MI'),
        e.nik, e.name, e.department,
        case s.kind when 'masuk' then 'Absen masuk' when 'pulang' then 'Absen pulang'
          when 'istirahat_keluar' then 'Istirahat keluar' when 'istirahat_kembali' then 'Istirahat kembali'
          when 'dinas_keluar' then 'Dinas luar keluar' when 'dinas_kembali' then 'Dinas luar kembali' else s.kind end,
        case when s.by_emp is not null then 'Tablet LP-PK' else coalesce((select name from kiosk_devices k where k.id = s.device_id), 'Tablet pintu') end,
        coalesce(s.note, '')) order by s.scanned_at), '[]')
      from scan_log s join emp e on e.id = s.employee_id
      where s.kind in ('masuk','pulang','istirahat_keluar','istirahat_kembali','dinas_keluar','dinas_kembali')
        and (s.scanned_at at time zone 'Asia/Jakarta')::date between p_from and p_to),
    'izin', (select coalesce(jsonb_agg(z order by z->>1, z->>0), '[]') from (
        select jsonb_build_array('PJ-' || lpad(r.id::text, 4, '0'), r.date_from, e.nik, e.name, e.department,
                 case when r.type::text = 'pakai_hp' then 'Izin pakai HP' else 'Dinas luar' end,
                 to_char(r.corr_in, 'HH24:MI'), to_char(r.corr_out, 'HH24:MI'), r.reason,
                 case r.status when 'approved' then 'Disetujui' when 'pending' then 'Menunggu' when 'rejected' then 'Ditolak' else 'Dibatalkan' end,
                 coalesce((select name from employees where id = r.decided_by), '-'),
                 to_char(x.out_at at time zone 'Asia/Jakarta', 'HH24:MI'), to_char(x.back_at at time zone 'Asia/Jakarta', 'HH24:MI')) z
          from requests r join emp e on e.id = r.employee_id
          left join lateral (select min(out_at) out_at, max(back_at) back_at from door_exits dx where dx.request_id = r.id) x on true
         where r.type::text in ('pakai_hp','dinas_luar') and r.date_from between p_from and p_to and r.status <> 'cancelled'
        union all
        select jsonb_build_array('-', dx.work_date, e.nik, e.name, e.department, 'Dinas luar', null, null, '-',
                 'Tidak ada pengajuan', '-', to_char(dx.out_at at time zone 'Asia/Jakarta', 'HH24:MI'), to_char(dx.back_at at time zone 'Asia/Jakarta', 'HH24:MI'))
          from door_exits dx join emp e on e.id = dx.employee_id
         where dx.kind = 'dinas_luar' and dx.request_id is null and dx.work_date between p_from and p_to) q)
  ) into v_out;

  perform audit('Menarik data absensi (Excel)', jsonb_build_object('jenis', p_jenis, 'dari', p_from, 'sampai', p_to,
    'bagian', coalesce(array_to_string(p_depts, ', '), 'Semua'), 'karyawan', v_out->>'emp',
    'jumlah_karyawan', jsonb_array_length(v_out->'employees')));
  return v_out;
end $function$;
