-- =====================================================================
-- Tablet LP-PK versi gabungan (permintaan Erik, 9 Des 2026)
--  - Hasil scan tampil instan dari data hari ini di tablet (lp_snapshot),
--    lalu scan dikirim di latar belakang dengan jam scan aslinya
--    (lp_scan_at, p_at) dan ID unik per scan (p_client_id) agar scan yang
--    terkirim ulang tidak tercatat dua kali.
--  - QR karyawan dikirim ke tablet hanya sebagai hash SHA-256, bukan kodenya.
--  - lp_scan lama tetap ada (dipakai versi aplikasi sebelumnya).
-- Aman dijalankan ulang.
-- =====================================================================

alter table scan_log add column if not exists client_id text;
create unique index if not exists scan_log_client_idx on scan_log(client_id) where client_id is not null;

create or replace function lp_scan_at(p_qr text, p_mode text, p_photo text default null, p_at timestamptz default null,
  p_client_id text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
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
    'time', v_now, 'name', v_emp.name, 'nik', v_emp.nik, 'department', v_emp.department, 'role_label', role_label(v_emp.role),
    'shift', w.shift_name, 'shift_start', w.t_start, 'shift_end', w.t_end,
    'check_in', v_att.check_in, 'check_out', v_att.check_out,
    'late_minutes', coalesce((v_res->>'late_minutes')::int, 0), 'early_minutes', coalesce((v_res->>'early_minutes')::int, 0),
    'minutes', v_min, 'out_at', v_x.out_at, 'izin', izin_today(v_emp.id, v_today),
    'request', case when v_r.id is null then null else jsonb_build_object('code', 'PJ-' || lpad(v_r.id::text, 4, '0'), 'status', v_r.status,
      'start', v_r.corr_in, 'end', v_r.corr_out, 'reason', v_r.reason,
      'decider', (select name from employees where id = v_r.decided_by), 'approver', (select name from employees where id = v_r.approver_id)) end
  );
end $$;

-- lp_scan lama: sama, tanpa jam & ID (kompatibel dengan versi aplikasi sebelumnya)
create or replace function lp_scan(p_qr text, p_mode text, p_photo text default null) returns jsonb
language sql security definer set search_path = public as $$
  select lp_scan_at(p_qr, p_mode, p_photo, null, null)
$$;

-- Data hari ini untuk keputusan instan di tablet LP-PK.
create or replace function lp_snapshot() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_today date := local_today();
begin
  if not is_lp() then raise exception 'Hanya akun LP-PK'; end if;
  return jsonb_build_object(
    'now', now(), 'today', v_today,
    'grace', setting_int('grace_minutes', 5), 'dup', setting_int('duplicate_minutes', 2), 'break', setting_int('break_minutes', 60),
    'employees', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'h', encode(extensions.digest(e.qr_token, 'sha256'), 'hex'),
        'name', e.name, 'nik', e.nik, 'department', e.department, 'role_label', role_label(e.role),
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
end $$;

revoke execute on function lp_scan_at(text, text, text, timestamptz, text), lp_snapshot() from public, anon;
grant execute on function lp_scan_at(text, text, text, timestamptz, text), lp_snapshot() to authenticated;
