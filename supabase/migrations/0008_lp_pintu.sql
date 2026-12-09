-- =====================================================================
-- LP Pintu Karyawan (permintaan Erik, 9 Des 2026)
--  - Akun bersama petugas LP di pintu karyawan: karyawan dengan tanda
--    lp_pintu = true. Hanya bisa MELIHAT rekap, tidak bisa mengubah data,
--    tidak punya jadwal/absen, dan tidak ikut dalam rekap karyawan.
--  - Rekap untuk LP (juga Manager, HR, Store Manager):
--      1. absensi per tanggal (hadir, belum/tidak hadir, terlambat)
--      2. kesesuaian dengan jadwal + status approval atasan bila tidak sesuai
--      3. izin pakai HP
--      4. izin keluar-masuk area kerja (dinas luar)
--  - Pengajuan pakai_hp / dinas_luar: satu tanggal, jam mulai–selesai,
--    disetujui atasan seperti pengajuan lain (tidak mengubah jadwal).
-- Membutuhkan 0007. Aman dijalankan ulang.
-- =====================================================================

alter table employees add column if not exists lp_pintu boolean not null default false;
grant select (lp_pintu) on employees to authenticated;

create or replace function is_lp() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select lp_pintu from employees where user_id = auth.uid() and active), false)
$$;

-- Profil: tambah tanda lp_pintu (lainnya sama dengan 0004).
create or replace function my_profile() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v employees; v_sup employees; w record;
begin
  select * into v from employees where user_id = auth.uid() and active;
  if not found then return null; end if;
  select * into v_sup from employees where id = v.supervisor_id;
  select * into w from shift_window(v.id, local_today());
  return jsonb_build_object(
    'id', v.id, 'nik', v.nik, 'name', v.name, 'role', v.role, 'role_label', case when v.lp_pintu then 'LP Pintu' else role_label(v.role) end,
    'department', v.department, 'qr_token', v.qr_token, 'leave_quota', v.leave_quota,
    'leave_used', leave_used(v.id, extract(year from local_today())::int),
    'supervisor', case when v_sup.id is null then null else jsonb_build_object('id', v_sup.id, 'name', v_sup.name, 'role_label', role_label(v_sup.role)) end,
    'has_subordinates', exists (select 1 from team_ids(v.id) t join employees e on e.id = t where e.active),
    'is_admin', v.role in ('manager','hr','store_manager'),
    'can_audit', v.role in ('hr','store_manager'),
    'can_edit_schedule', v.role in ('team_leader','manager','hr','store_manager'),
    'lp_pintu', v.lp_pintu,
    'can_lp_report', v.lp_pintu or v.role in ('manager','hr','store_manager'),
    'today', local_today(),
    'today_shift', case when w.shift_code is null then null else jsonb_build_object('code', w.shift_code, 'name', w.shift_name, 'start', w.t_start, 'end', w.t_end, 'is_work', w.is_work) end
  );
end $$;

-- Pengajuan: sama dengan 0002, ditambah pakai_hp & dinas_luar (jam di corr_in/corr_out).
create or replace function submit_request(p_type req_type, p_from date, p_to date, p_reason text,
  p_new_shift text default null, p_in time default null, p_out time default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare v employees; v_id bigint; v_to date := coalesce(p_to, p_from); v_days int; v_today date := local_today();
        v_auto boolean; r requests; v_jam boolean := p_type::text in ('koreksi_absen','pakai_hp','dinas_luar');
begin
  select * into v from employees where user_id = auth.uid() and active;
  if v.id is null then raise exception 'Belum login'; end if;
  if v.lp_pintu then raise exception 'Akun LP Pintu tidak membuat pengajuan'; end if;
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
  elsif p_type::text in ('pakai_hp', 'dinas_luar') then
    if p_in is null or p_out is null then
      raise exception '%', case when p_type::text = 'pakai_hp' then 'Isi jam mulai dan jam selesai memakai HP' else 'Isi jam keluar dan jam kembali' end;
    end if;
    if p_out <= p_in then raise exception '%', case when p_type::text = 'pakai_hp' then 'Jam selesai harus setelah jam mulai' else 'Jam kembali harus setelah jam keluar' end; end if;
    if v_to <> p_from then raise exception 'Izin ini hanya untuk satu tanggal'; end if;
    if p_from < v_today then raise exception 'Izin diajukan untuk hari ini atau setelahnya'; end if;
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
          case when v_jam then p_in end,
          case when v_jam then p_out end,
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

create or replace function lp_check() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_lp() or is_admin()) then raise exception 'Rekap ini hanya untuk LP Pintu, Manager, HR, dan Store Manager'; end if;
end $$;

-- 1 & 2. Rekap absensi dan kesesuaian jadwal per tanggal.
-- status: sesuai | terlambat | tidak_hadir | belum_mulai | libur | masuk_saat_libur | masuk_tanpa_jadwal | tanpa_jadwal
-- approval (pengajuan atasan untuk tanggal itu): disetujui | menunggu | ditolak | belum_ada
create or replace function lp_rekap(p_date date default null, p_dept text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d date := coalesce(p_date, local_today());
begin
  perform lp_check();
  return coalesce((
    select jsonb_agg(x order by x->>'department', x->>'name') from (
      select jsonb_build_object(
        'id', e.id, 'nik', e.nik, 'name', e.name, 'department', e.department, 'role_label', role_label(e.role),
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
      where e.active and not e.lp_pintu and (p_dept is null or e.department = p_dept)
    ) t), '[]');
end $$;

-- 3 & 4. Izin pakai HP dan dinas luar per tanggal.
create or replace function lp_izin(p_date date default null, p_type text default null, p_dept text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d date := coalesce(p_date, local_today()); v_now time := (now() at time zone 'Asia/Jakarta')::time;
begin
  perform lp_check();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', r.id, 'code', 'PJ-' || lpad(r.id::text, 4, '0'), 'type', r.type, 'status', r.status,
        'nik', e.nik, 'name', e.name, 'department', e.department, 'role_label', role_label(e.role),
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
       and r.date_from = d and r.status <> 'cancelled' and (p_dept is null or e.department = p_dept)), '[]');
end $$;

revoke execute on function is_lp(), lp_check(), lp_rekap(date, text), lp_izin(date, text, text) from public, anon;
grant execute on function is_lp(), lp_rekap(date, text), lp_izin(date, text, text) to authenticated;
revoke execute on function lp_check() from authenticated;
