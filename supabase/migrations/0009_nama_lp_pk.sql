-- =====================================================================
-- Penamaan LP Pintu Karyawan menjadi LP-PK (permintaan Erik, 9 Des 2026)
-- Akun bersama: NIK LP-PK, nama "LP-PK". Label & pesan ikut diganti.
-- Fungsi di bawah sama dengan 0008, hanya teksnya. Aman dijalankan ulang.
-- =====================================================================

update employees set nik = 'LP-PK', name = 'LP-PK' where lp_pintu and nik = 'LP-PINTU';
update employees set name = 'LP-PK' where lp_pintu and name = 'LP Pintu Karyawan';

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
    'today', local_today(),
    'today_shift', case when w.shift_code is null then null else jsonb_build_object('code', w.shift_code, 'name', w.shift_name, 'start', w.t_start, 'end', w.t_end, 'is_work', w.is_work) end
  );
end $$;

create or replace function submit_request(p_type req_type, p_from date, p_to date, p_reason text,
  p_new_shift text default null, p_in time default null, p_out time default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare v employees; v_id bigint; v_to date := coalesce(p_to, p_from); v_days int; v_today date := local_today();
        v_auto boolean; r requests; v_jam boolean := p_type::text in ('koreksi_absen','pakai_hp','dinas_luar');
begin
  select * into v from employees where user_id = auth.uid() and active;
  if v.id is null then raise exception 'Belum login'; end if;
  if v.lp_pintu then raise exception 'Akun LP-PK tidak membuat pengajuan'; end if;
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
  if not (is_lp() or is_admin()) then raise exception 'Rekap ini hanya untuk LP-PK, Manager, HR, dan Store Manager'; end if;
end $$;
