-- =====================================================================
-- Tablet pintu LP-PK & tarik data Excel (permintaan Erik, 9 Des 2026)
--  1. Tablet pintu dipakai akun LP-PK: scan QR karyawan dengan tiga mode
--     Absen (masuk/pulang), Istirahat (keluar/kembali), Dinas Luar
--     (keluar/kembali). Istirahat tanpa approval, batas waktu di
--     pengaturan break_minutes (awal 60). Dinas luar tanpa izin yang
--     disetujui tetap dicatat dan ditandai.
--  2. Logika absen masuk/pulang dipindah ke attendance_punch() agar
--     tablet kiosk lama dan tablet LP-PK memakai aturan yang sama.
--  3. Tarik data absensi (Excel) hanya untuk HR dan Store Manager;
--     setiap tarikan dicatat di audit log.
-- Aman dijalankan ulang.
-- =====================================================================

insert into settings(key, value, label) values
  ('break_minutes', '60', 'Batas istirahat (menit)')
on conflict (key) do nothing;

alter table scan_log drop constraint if exists scan_log_kind_check;
alter table scan_log add constraint scan_log_kind_check check (kind in
  ('masuk','pulang','duplikat','tidak_dikenal','nonaktif',
   'istirahat_keluar','istirahat_kembali','dinas_keluar','dinas_kembali'));
alter table scan_log add column if not exists by_emp uuid references employees(id) on delete set null;
alter table scan_log add column if not exists note text;

create table if not exists door_exits (
  id          bigint generated always as identity primary key,
  employee_id uuid not null references employees(id) on delete cascade,
  work_date   date not null,
  kind        text not null check (kind in ('istirahat','dinas_luar')),
  out_at      timestamptz not null,
  back_at     timestamptz,
  request_id  bigint references requests(id) on delete set null,
  scanned_by  uuid references employees(id) on delete set null,
  created_at  timestamptz not null default now(),
  check (back_at is null or back_at >= out_at)
);
create index if not exists door_exits_date_idx on door_exits(work_date);
create index if not exists door_exits_emp_idx on door_exits(employee_id, out_at desc);
alter table door_exits enable row level security;
drop policy if exists door_exits_read on door_exits;
create policy door_exits_read on door_exits for select to authenticated using (employee_id in (select visible_emp_ids()));
grant select on door_exits to authenticated;

-- ---------------------------------------------------------------------
-- Absen masuk/pulang (dipakai kiosk_scan dan lp_scan)
-- ---------------------------------------------------------------------
create or replace function attendance_punch(p_emp uuid, p_at timestamptz, p_device uuid, p_photo text, p_by uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_emp employees; v_att attendance; v_last scan_log; v_date date; w record; v_kind text;
  v_late int := 0; v_early int := 0; v_at timestamptz := p_at;
  v_grace int := setting_int('grace_minutes', 5); v_dup int := setting_int('duplicate_minutes', 2);
begin
  select * into v_emp from employees where id = p_emp;
  -- Scan ganda (QR terbaca dua kali dalam beberapa detik/menit) diabaikan.
  select * into v_last from scan_log
   where employee_id = v_emp.id and kind in ('masuk','pulang')
     and scanned_at between v_at - make_interval(mins => v_dup) and v_at + make_interval(mins => v_dup)
   order by scanned_at desc limit 1;
  if v_last.id is not null then
    insert into scan_log(device_id, employee_id, scanned_at, kind, photo, by_emp) values (p_device, v_emp.id, v_at, 'duplikat', null, p_by);
    return jsonb_build_object('status', 'duplikat', 'name', v_emp.name, 'kind', v_last.kind, 'time', v_last.scanned_at);
  end if;

  -- Masih ada absen masuk yang belum ditutup (maks. 16 jam lalu) → absen pulang.
  select * into v_att from attendance
   where employee_id = v_emp.id and check_out is null and check_in is not null
     and check_in <= v_at and check_in > v_at - interval '16 hours'
   order by check_in desc limit 1;

  if v_att.id is null then
    v_date := (v_at at time zone 'Asia/Jakarta')::date;
    select * into v_att from attendance where employee_id = v_emp.id and work_date = v_date;
  end if;

  if v_att.id is not null and v_att.check_in is not null then
    v_kind := 'pulang';
    select * into w from shift_window(v_emp.id, v_att.work_date);
    if w.t_end is not null and v_at < w.t_end then v_early := minutes_between(v_at, w.t_end); end if;
    v_late := v_att.late_minutes;
    update attendance set check_out = greatest(coalesce(check_out, v_at), v_at), early_minutes = v_early,
      device_id = p_device, updated_at = now() where id = v_att.id;
  else
    v_kind := 'masuk';
    v_date := coalesce(v_att.work_date, (v_at at time zone 'Asia/Jakarta')::date);
    select * into w from shift_window(v_emp.id, v_date);
    if w.t_start is not null and minutes_between(w.t_start, v_at) > v_grace then
      v_late := minutes_between(w.t_start, v_at);
    end if;
    insert into attendance(employee_id, work_date, shift_code, check_in, late_minutes, device_id)
    values (v_emp.id, v_date, w.shift_code, v_at, v_late, p_device)
    on conflict (employee_id, work_date) do update set check_in = excluded.check_in, late_minutes = excluded.late_minutes,
      shift_code = excluded.shift_code, device_id = excluded.device_id, updated_at = now();
  end if;

  insert into scan_log(device_id, employee_id, scanned_at, kind, photo, by_emp) values (p_device, v_emp.id, v_at, v_kind, p_photo, p_by);

  return jsonb_build_object('status', 'ok', 'kind', v_kind, 'name', v_emp.name, 'nik', v_emp.nik,
    'role_label', role_label(v_emp.role), 'time', v_at, 'shift', w.shift_name,
    'shift_start', w.t_start, 'shift_end', w.t_end,
    'late_minutes', case when v_kind = 'masuk' then v_late else 0 end, 'early_minutes', v_early);
end $$;

-- Tablet kiosk lama: sama seperti 0001, absen lewat attendance_punch().
create or replace function kiosk_scan(p_token text, p_qr text, p_at timestamptz default null, p_photo text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_dev kiosk_devices; v_emp employees; v_at timestamptz;
begin
  select * into v_dev from kiosk_devices where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and active;
  if v_dev.id is null then raise exception 'TABLET_TIDAK_TERDAFTAR'; end if;
  update kiosk_devices set last_seen = now() where id = v_dev.id;

  v_at := coalesce(p_at, now());
  if v_at > now() + interval '5 minutes' then v_at := now(); end if;
  if v_at < now() - interval '3 days' then raise exception 'SCAN_KEDALUWARSA'; end if;
  if p_photo is not null and (length(p_photo) > 300000 or p_photo not like 'data:image/%') then p_photo := null; end if;

  select * into v_emp from employees where qr_token = trim(p_qr);
  if v_emp.id is null or not v_emp.active then
    insert into scan_log(device_id, employee_id, scanned_at, kind, photo, raw)
    values (v_dev.id, v_emp.id, v_at, case when v_emp.id is null then 'tidak_dikenal' else 'nonaktif' end, p_photo, left(p_qr, 120));
    return jsonb_build_object('status', case when v_emp.id is null then 'tidak_dikenal' else 'nonaktif' end,
                              'name', v_emp.name);
  end if;
  return attendance_punch(v_emp.id, v_at, v_dev.id, p_photo, null);
end $$;

-- Ringkasan izin hari ini untuk kartu hasil scan.
create or replace function izin_today(p_emp uuid, p_date date) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'code', 'PJ-' || lpad(r.id::text, 4, '0'), 'type', r.type, 'status', r.status, 'start', r.corr_in, 'end', r.corr_out,
           'reason', r.reason, 'decider', (select name from employees where id = r.decided_by),
           'approver', (select name from employees where id = r.approver_id)) order by r.corr_in), '[]')
    from requests r
   where r.employee_id = p_emp and r.date_from = p_date and r.type::text in ('pakai_hp','dinas_luar')
     and r.status in ('approved','pending')
$$;

-- ---------------------------------------------------------------------
-- Scan di tablet pintu oleh akun LP-PK
-- p_mode: absen | istirahat | dinas_luar
-- ---------------------------------------------------------------------
create or replace function lp_scan(p_qr text, p_mode text, p_photo text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := my_emp_id(); v_emp employees; v_now timestamptz := now(); v_today date := local_today();
  v_x door_exits; v_r requests; v_res jsonb; v_kind text; v_dir text; v_verdict text := 'ok'; v_min int; v_lim int;
  v_dup int := setting_int('duplicate_minutes', 2); w record; v_att attendance; v_note text;
begin
  if not is_lp() then raise exception 'Scan pintu hanya untuk akun LP-PK'; end if;
  if p_mode not in ('absen','istirahat','dinas_luar') then raise exception 'Pilih jenis scan'; end if;
  if p_photo is not null and (length(p_photo) > 300000 or p_photo not like 'data:image/%') then p_photo := null; end if;

  select * into v_emp from employees where qr_token = trim(p_qr);
  if v_emp.id is null or not v_emp.active or v_emp.lp_pintu then
    insert into scan_log(employee_id, scanned_at, kind, photo, raw, by_emp)
    values (case when v_emp.lp_pintu then null else v_emp.id end, v_now,
            case when v_emp.id is null or v_emp.lp_pintu then 'tidak_dikenal' else 'nonaktif' end, p_photo, left(p_qr, 120), v_me);
    return jsonb_build_object('status', case when v_emp.id is null or v_emp.lp_pintu then 'tidak_dikenal' else 'nonaktif' end, 'name', v_emp.name);
  end if;

  if p_mode = 'absen' then
    v_res := attendance_punch(v_emp.id, v_now, null, p_photo, v_me);
    v_kind := case when v_res->>'status' = 'duplikat' then 'duplikat' else v_res->>'kind' end;
    v_dir := v_kind;
  else
    -- scan ganda untuk mode ini
    if exists (select 1 from scan_log where employee_id = v_emp.id
                and kind like case when p_mode = 'istirahat' then 'istirahat_%' else 'dinas_%' end
                and scanned_at > v_now - make_interval(mins => v_dup)) then
      v_kind := 'duplikat'; v_dir := 'duplikat';
    else
      select * into v_x from door_exits
       where employee_id = v_emp.id and kind = p_mode and back_at is null and out_at > v_now - interval '16 hours'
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
      insert into scan_log(employee_id, scanned_at, kind, photo, by_emp, note) values (v_emp.id, v_now, v_kind, p_photo, v_me, v_note);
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

-- Daftar karyawan istirahat & keluar pada satu tanggal (yang masih di luar di atas).
create or replace function lp_exits(p_date date default null, p_dept text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d date := coalesce(p_date, local_today()); v_lim int := setting_int('break_minutes', 60);
begin
  perform lp_check();
  return coalesce((
    select jsonb_agg(x order by (x->>'back_at') is not null, x->>'out_at' desc) from (
      select jsonb_build_object(
        'id', dx.id, 'kind', dx.kind, 'name', e.name, 'nik', e.nik, 'department', e.department,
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
      where dx.work_date = d and (p_dept is null or e.department = p_dept)
    ) t), '[]');
end $$;

-- Scan terakhir hari ini (semua mode, semua tablet).
create or replace function lp_recent_scans(p_limit int default 8) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform lp_check();
  return coalesce((select jsonb_agg(jsonb_build_object('time', s.scanned_at, 'kind', s.kind, 'note', s.note, 'name', e.name, 'department', e.department)
                                    order by s.scanned_at desc)
    from (select * from scan_log where scanned_at >= at_local(local_today(), '00:00') and kind not in ('duplikat')
           order by scanned_at desc limit least(greatest(p_limit, 1), 30)) s
    left join employees e on e.id = s.employee_id), '[]');
end $$;

-- ---------------------------------------------------------------------
-- Tarik data absensi (Excel): hanya HR dan Store Manager
-- ---------------------------------------------------------------------
create or replace function can_export() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('hr','store_manager'), false) and not coalesce(is_lp(), false)
$$;

create or replace function hr_export_absensi(p_from date, p_to date, p_depts text[] default null, p_emp uuid default null,
  p_jenis text default 'Periode') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_today date := local_today(); v_lim int := setting_int('break_minutes', 60); v_out jsonb;
begin
  if not can_export() then raise exception 'Tarik data absensi hanya untuk HR dan Store Manager'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Periode tidak valid'; end if;
  if p_to - p_from > 366 then raise exception 'Maksimal 12 bulan per tarikan'; end if;
  if p_depts is not null and cardinality(p_depts) = 0 then p_depts := null; end if;

  with emp as (
    select e.* from employees e
     where not e.lp_pintu and (p_depts is null or e.department = any(p_depts)) and (p_emp is null or e.id = p_emp)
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
end $$;

-- Pratinjau ringkasan per bagian sebelum menarik data (tidak dicatat sebagai tarikan).
create or replace function hr_export_preview(p_from date, p_to date, p_depts text[] default null, p_emp uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_today date := local_today(); v_lim int := setting_int('break_minutes', 60);
begin
  if not can_export() then raise exception 'Hanya HR dan Store Manager'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then return '[]'; end if;
  if p_depts is not null and cardinality(p_depts) = 0 then p_depts := null; end if;
  return coalesce((select jsonb_agg(x order by x->>'department') from (
    select jsonb_build_object('department', coalesce(e.department, '-'), 'karyawan', count(distinct e.id),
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
    where not e.lp_pintu and (p_depts is null or e.department = any(p_depts)) and (p_emp is null or e.id = p_emp)
      and (e.active or exists (select 1 from attendance a where a.employee_id = e.id and a.work_date between p_from and p_to))
    group by coalesce(e.department, '-')) t), '[]');
end $$;

-- Riwayat tarikan (dari audit log).
create or replace function hr_export_history(p_limit int default 20) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_export() then raise exception 'Hanya HR dan Store Manager'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('at', a.at, 'actor', a.actor, 'detail', a.detail) order by a.at desc)
    from (select * from audit_log where action = 'Menarik data absensi (Excel)' order by at desc limit least(greatest(p_limit, 1), 100)) a), '[]');
end $$;

-- Profil: tanda can_export (lainnya sama dengan 0009).
create or replace function my_profile() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v employees; v_sup employees; w record;
begin
  select * into v from employees where user_id = auth.uid() and active;
  if not found then return null; end if;
  select * into v_sup from employees where id = v.supervisor_id;
  select * into w from shift_window(v.id, local_today());
  return jsonb_build_object(
    'id', v.id, 'nik', v.nik, 'name', v.name, 'role', v.role, 'role_label', case when v.lp_pintu then 'LP-PK' else role_label(v.role) end,
    'department', v.department, 'qr_token', v.qr_token, 'leave_quota', v.leave_quota,
    'leave_used', leave_used(v.id, extract(year from local_today())::int),
    'supervisor', case when v_sup.id is null then null else jsonb_build_object('id', v_sup.id, 'name', v_sup.name, 'role_label', role_label(v_sup.role)) end,
    'has_subordinates', exists (select 1 from team_ids(v.id) t join employees e on e.id = t where e.active),
    'is_admin', v.role in ('manager','hr','store_manager'),
    'can_audit', v.role in ('hr','store_manager'),
    'can_edit_schedule', v.role in ('team_leader','manager','hr','store_manager'),
    'lp_pintu', v.lp_pintu,
    'can_lp_report', v.lp_pintu or v.role in ('manager','hr','store_manager'),
    'can_export', v.role in ('hr','store_manager') and not v.lp_pintu,
    'break_minutes', setting_int('break_minutes', 60),
    'today', local_today(),
    'today_shift', case when w.shift_code is null then null else jsonb_build_object('code', w.shift_code, 'name', w.shift_name, 'start', w.t_start, 'end', w.t_end, 'is_work', w.is_work) end
  );
end $$;

revoke execute on function attendance_punch(uuid, timestamptz, uuid, text, uuid), izin_today(uuid, date),
  lp_scan(text, text, text), lp_exits(date, text), lp_recent_scans(int), can_export(),
  hr_export_absensi(date, date, text[], uuid, text), hr_export_history(int), hr_export_preview(date, date, text[], uuid) from public, anon;
grant execute on function lp_scan(text, text, text), lp_exits(date, text), lp_recent_scans(int), can_export(),
  hr_export_absensi(date, date, text[], uuid, text), hr_export_history(int), hr_export_preview(date, date, text[], uuid) to authenticated;
revoke execute on function attendance_punch(uuid, timestamptz, uuid, text, uuid), izin_today(uuid, date) from authenticated;
