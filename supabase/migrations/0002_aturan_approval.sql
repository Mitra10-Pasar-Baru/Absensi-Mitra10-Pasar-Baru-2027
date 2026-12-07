-- =====================================================================
-- Aturan approval (permintaan Erik, 7 Des 2026)
--  1. Puncak rantai: pengajuan Manager, HR, dan Store Manager tidak perlu
--     approval. Pengajuan langsung berlaku dan tercatat di audit log.
--  2. Bila Team Leader (atasan langsung Staff) berhalangan, Team Leader lain
--     boleh menyetujui sebagai wakil. Setelah itu pengajuan tetap harus
--     disetujui Manager (atasan Team Leader tersebut) sebelum berlaku.
--     Penolakan oleh wakil langsung final karena tidak mengubah apa pun.
--     "Berhalangan" = akun nonaktif, jadwal hari ini Libur/Cuti/Sakit/Izin,
--     atau belum merespons setelah N hari (pengaturan escalate_days).
-- Aman dijalankan ulang.
-- =====================================================================

alter table requests add column if not exists delegate_id  uuid references employees(id) on delete set null;
alter table requests add column if not exists delegate_at  timestamptz;
alter table requests add column if not exists delegate_via text;
alter table requests add column if not exists delegate_note text;

alter table requests drop constraint if exists requests_decided_via_check;
alter table requests add constraint requests_decided_via_check check (decided_via in ('scan','daftar','otomatis'));
alter table requests drop constraint if exists requests_delegate_via_check;
alter table requests add constraint requests_delegate_via_check check (delegate_via in ('scan','daftar'));

update settings set label = 'Atasan dianggap berhalangan bila belum merespons setelah (hari)' where key = 'escalate_days';

-- Peran yang pengajuannya tidak perlu approval.
create or replace function needs_approval(r role_t) returns boolean
language sql immutable as $$ select r in ('staff','team_leader') $$;

-- Atasan yang tercatat di pengajuan sedang berhalangan?
create or replace function approver_unavailable(r requests) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v employees;
begin
  select * into v from employees where id = r.approver_id;
  if v.id is null or not v.active then return true; end if;
  if now() - r.created_at > make_interval(days => setting_int('escalate_days', 2)) then return true; end if;
  return exists (select 1 from schedules where employee_id = v.id and work_date = local_today()
                   and shift_code in ('L','C','SK','I'));
end $$;

-- Manager yang memberi persetujuan akhir setelah wakil: atasan dari Team Leader
-- yang tercatat; bila nonaktif, naik ke atasannya.
create or replace function final_approver_id(r requests) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v_id uuid; v employees;
begin
  select supervisor_id into v_id from employees where id = r.approver_id;
  loop
    select * into v from employees where id = v_id;
    exit when v.id is null or v.active;
    v_id := v.supervisor_id;
  end loop;
  return v.id;
end $$;

-- Peran pengguna terhadap sebuah pengajuan: 'final' (keputusannya berlaku),
-- 'wakil' (menyetujui mewakili Team Leader, lalu menunggu Manager), atau null.
create or replace function decide_as(r requests, p_me uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare v_appr employees; v_me employees;
begin
  if p_me is null or r.status <> 'pending' or p_me = r.employee_id then return null; end if;
  select * into v_me from employees where id = p_me and active;
  if v_me.id is null then return null; end if;
  select * into v_appr from employees where id = r.approver_id;

  -- Tahap 2: wakil sudah menyetujui, tinggal Manager.
  if r.delegate_id is not null then
    return case when p_me = final_approver_id(r) then 'final' end;
  end if;

  -- Tahap 1
  if p_me = r.approver_id then return 'final'; end if;
  if v_appr.id is null then
    return case when p_me = (select supervisor_id from employees where id = r.employee_id) then 'final' end;
  end if;
  if not approver_unavailable(r) then return null; end if;
  if v_appr.role = 'team_leader' then
    if p_me = final_approver_id(r) then return 'final'; end if;      -- Manager boleh langsung memutuskan
    if v_me.role = 'team_leader' then return 'wakil'; end if;          -- Team Leader lain sebagai wakil
    return null;
  end if;
  -- Atasan selain Team Leader berhalangan: naik ke atasannya.
  return case when p_me = v_appr.supervisor_id then 'final' end;
end $$;

create or replace function can_decide(r requests, p_me uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select decide_as(r, p_me) is not null
$$;

create or replace function request_json(r requests) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(r) - 'qr_token' || jsonb_build_object(
    'code', 'PJ-' || lpad(r.id::text, 4, '0'),
    'employee', (select jsonb_build_object('name', e.name, 'nik', e.nik, 'role_label', role_label(e.role), 'department', e.department) from employees e where e.id = r.employee_id),
    'approver', (select jsonb_build_object('name', e.name, 'role_label', role_label(e.role)) from employees e where e.id = r.approver_id),
    'delegate', (select jsonb_build_object('name', e.name, 'role_label', role_label(e.role)) from employees e where e.id = r.delegate_id),
    'final_approver', case when r.delegate_id is not null then
        (select jsonb_build_object('name', e.name, 'role_label', role_label(e.role)) from employees e where e.id = final_approver_id(r)) end,
    'decider',  (select jsonb_build_object('name', e.name, 'role_label', role_label(e.role)) from employees e where e.id = r.decided_by),
    'new_shift_name', (select name from shifts where code = r.new_shift),
    'current_shifts', (select coalesce(jsonb_agg(jsonb_build_object('date', s.work_date, 'code', s.shift_code, 'name', sh.name) order by s.work_date), '[]')
                         from schedules s join shifts sh on sh.code = s.shift_code where s.employee_id = r.employee_id and s.work_date between r.date_from and r.date_to),
    'leave_left', (select e.leave_quota - leave_used(e.id, extract(year from r.date_from)::int) from employees e where e.id = r.employee_id),
    'can_decide', can_decide(r, my_emp_id()),
    'decide_as', decide_as(r, my_emp_id())
  )
$$;

-- Wakil boleh membuka pengajuan yang bisa ia putuskan walau pemohon bukan bawahannya.
create or replace function get_request(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r requests;
begin
  select * into r from requests where id = p_id;
  if r.id is null or not (r.employee_id in (select visible_emp_ids()) or can_decide(r, my_emp_id())) then
    raise exception 'Pengajuan tidak ditemukan';
  end if;
  return request_json(r);
end $$;

-- Menerapkan pengajuan yang disetujui ke jadwal / absensi.
create or replace function apply_request(r requests, p_actor uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d date; v_code text; w record; v_in timestamptz; v_out timestamptz; v_late int := 0; v_early int := 0;
begin
  if r.type in ('tukar_jadwal','cuti','sakit','izin') then
    v_code := case r.type when 'tukar_jadwal' then r.new_shift when 'cuti' then 'C' when 'sakit' then 'SK' else 'I' end;
    for d in select generate_series(r.date_from, r.date_to, interval '1 day')::date loop
      insert into schedules(employee_id, work_date, shift_code, updated_by) values (r.employee_id, d, v_code, p_actor)
      on conflict (employee_id, work_date) do update set shift_code = excluded.shift_code, updated_at = now(), updated_by = p_actor;
    end loop;
  elsif r.type = 'koreksi_absen' then
    select * into w from shift_window(r.employee_id, r.date_from);
    v_in := case when r.corr_in is not null then at_local(r.date_from, r.corr_in) end;
    v_out := case when r.corr_out is not null then
      at_local(r.date_from + case when r.corr_in is not null and r.corr_out <= r.corr_in then 1 else 0 end, r.corr_out) end;
    insert into attendance(employee_id, work_date, shift_code, check_in, check_out, source)
    values (r.employee_id, r.date_from, w.shift_code, v_in, v_out, 'koreksi')
    on conflict (employee_id, work_date) do update set
      check_in = coalesce(v_in, attendance.check_in), check_out = coalesce(v_out, attendance.check_out),
      source = 'koreksi', updated_at = now();
    select check_in, check_out into v_in, v_out from attendance where employee_id = r.employee_id and work_date = r.date_from;
    if w.t_start is not null and v_in is not null and minutes_between(w.t_start, v_in) > setting_int('grace_minutes', 5) then
      v_late := minutes_between(w.t_start, v_in); end if;
    if w.t_end is not null and v_out is not null and v_out < w.t_end then v_early := minutes_between(v_out, w.t_end); end if;
    update attendance set late_minutes = v_late, early_minutes = v_early
     where employee_id = r.employee_id and work_date = r.date_from;
  end if;
end $$;

create or replace function submit_request(p_type req_type, p_from date, p_to date, p_reason text,
  p_new_shift text default null, p_in time default null, p_out time default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare v employees; v_id bigint; v_to date := coalesce(p_to, p_from); v_days int; v_today date := local_today();
        v_auto boolean; r requests;
begin
  select * into v from employees where user_id = auth.uid() and active;
  if v.id is null then raise exception 'Belum login'; end if;
  v_auto := not needs_approval(v.role);
  if not v_auto and v.supervisor_id is null then raise exception 'Anda belum punya atasan di sistem. Hubungi HR.'; end if;
  if p_from is null or v_to < p_from then raise exception 'Tanggal tidak valid'; end if;
  v_days := v_to - p_from + 1;
  if v_days > 31 then raise exception 'Maksimal 31 hari per pengajuan'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Alasan wajib diisi'; end if;

  if p_type = 'tukar_jadwal' then
    if p_new_shift is null or not exists (select 1 from shifts where code = p_new_shift) then raise exception 'Pilih shift pengganti'; end if;
    if p_from < v_today then raise exception 'Perubahan jadwal hanya untuk hari ini atau setelahnya'; end if;
  elsif p_type = 'koreksi_absen' then
    if p_in is null and p_out is null then raise exception 'Isi jam masuk dan/atau pulang yang benar'; end if;
    if v_to <> p_from then raise exception 'Koreksi absen hanya untuk satu tanggal'; end if;
    if p_from > v_today or p_from < v_today - 31 then raise exception 'Koreksi absen hanya untuk 31 hari terakhir'; end if;
  elsif p_type = 'cuti' then
    if p_from < v_today then raise exception 'Cuti diajukan sebelum harinya'; end if;
    if leave_used(v.id, extract(year from p_from)::int) + v_days > v.leave_quota then
      raise exception 'Sisa cuti tidak cukup (sisa % hari)', v.leave_quota - leave_used(v.id, extract(year from p_from)::int);
    end if;
  end if;

  insert into requests(employee_id, type, date_from, date_to, new_shift, corr_in, corr_out, reason, approver_id,
                       status, decided_by, decided_at, decided_via)
  values (v.id, p_type, p_from, v_to,
          case when p_type = 'tukar_jadwal' then p_new_shift end,
          case when p_type = 'koreksi_absen' then p_in end,
          case when p_type = 'koreksi_absen' then p_out end,
          trim(p_reason),
          case when v_auto then null else v.supervisor_id end,
          case when v_auto then 'approved'::req_status else 'pending'::req_status end,
          case when v_auto then v.id end,
          case when v_auto then now() end,
          case when v_auto then 'otomatis' end)
  returning * into r;
  v_id := r.id;
  if v_auto then
    perform apply_request(r, v.id);
    perform audit('Membuat pengajuan (berlaku tanpa approval: ' || role_label(v.role) || ')',
      jsonb_build_object('id', v_id, 'jenis', p_type, 'dari', p_from, 'sampai', v_to));
  else
    perform audit('Membuat pengajuan', jsonb_build_object('id', v_id, 'jenis', p_type, 'dari', p_from, 'sampai', v_to));
  end if;
  return v_id;
end $$;

create or replace function request_by_qr(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r requests;
begin
  select * into r from requests where qr_token = trim(p_token);
  if r.id is null then raise exception 'QR pengajuan tidak dikenal'; end if;
  if r.status <> 'pending' then raise exception 'Pengajuan ini sudah diputuskan'; end if;
  if r.qr_expires < now() then raise exception 'QR pengajuan sudah kedaluwarsa. Minta pemohon membuka ulang QR-nya.'; end if;
  if not can_decide(r, my_emp_id()) then
    perform audit('Scan QR pengajuan ditolak: tidak berwenang', jsonb_build_object('id', r.id));
    raise exception '%', case when r.delegate_id is not null
      then 'Pengajuan ini sudah disetujui wakil dan sekarang menunggu Manager.'
      else 'Anda bukan atasan langsung pemohon. Team Leader lain hanya bisa mewakili bila atasan langsung sedang berhalangan.' end;
  end if;
  return request_json(r) || jsonb_build_object('scan_token', r.qr_token);
end $$;

create or replace function decide_request(p_id bigint, p_approve boolean, p_note text default null, p_scan_token text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r requests; v_me uuid := my_emp_id(); v_as text; v_via text; v_pemohon text;
begin
  select * into r from requests where id = p_id for update;
  if r.id is null then raise exception 'Pengajuan tidak ditemukan'; end if;
  v_as := decide_as(r, v_me);
  if v_as is null then raise exception 'Anda tidak berwenang memutuskan pengajuan ini'; end if;
  v_via := case when p_scan_token is not null and p_scan_token = r.qr_token and r.qr_expires > now() - interval '10 minutes' then 'scan' else 'daftar' end;
  v_pemohon := (select name from employees where id = r.employee_id);

  if v_as = 'wakil' and p_approve then
    update requests set delegate_id = v_me, delegate_at = now(), delegate_via = v_via,
      delegate_note = nullif(trim(p_note), ''), qr_token = null
    where id = r.id;
    perform audit('Menyetujui pengajuan sebagai wakil Team Leader (menunggu Manager)',
      jsonb_build_object('id', r.id, 'kode', 'PJ-' || lpad(r.id::text, 4, '0'), 'jenis', r.type, 'via', v_via,
                         'pemohon', v_pemohon, 'mewakili', (select name from employees where id = r.approver_id)));
  else
    update requests set status = case when p_approve then 'approved'::req_status else 'rejected'::req_status end,
      decided_by = v_me, decided_at = now(), decided_via = v_via, note = nullif(trim(p_note), ''), qr_token = null
    where id = r.id;
    if p_approve then perform apply_request(r, v_me); end if;
    perform audit(case when p_approve then 'Menyetujui pengajuan' else 'Menolak pengajuan' end
                  || case when v_as = 'wakil' then ' sebagai wakil Team Leader' else '' end,
      jsonb_build_object('id', r.id, 'kode', 'PJ-' || lpad(r.id::text, 4, '0'), 'jenis', r.type, 'via', v_via,
                         'pemohon', v_pemohon));
  end if;
  select * into r from requests where id = r.id;
  return request_json(r);
end $$;

-- Daftar pengajuan yang menunggu keputusan pengguna saat ini (termasuk sebagai wakil).
create or replace function my_approvals() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_me uuid := my_emp_id();
begin
  return coalesce((select jsonb_agg(request_json(r) order by r.created_at)
    from requests r where r.status = 'pending' and can_decide(r, v_me)), '[]');
end $$;

-- Fungsi bantu hanya dipanggil dari dalam fungsi lain; yang dipanggil aplikasi
-- (submit_request, get_request, request_by_qr, decide_request, my_approvals)
-- sudah diberi hak di 0001 dan tetap berlaku setelah diganti.
revoke execute on function needs_approval(role_t), approver_unavailable(requests), final_approver_id(requests),
  decide_as(requests, uuid), can_decide(requests, uuid), apply_request(requests, uuid), request_json(requests)
  from public, anon, authenticated;
