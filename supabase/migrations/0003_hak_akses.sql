-- =====================================================================
-- Matriks hak akses revisi Erik (7 Des 2026)
--  - Manager: lihat absen/jadwal/rekap semua karyawan, susun & terbitkan
--    jadwal, kelola karyawan, kode aktivasi, ID card/QR, pengaturan, tablet.
--    Audit log tetap hanya HR dan Store Manager.
--  - Team Leader: menyusun jadwal bawahannya (belum terbit pun terlihat).
--    Menerbitkan jadwal bulan tetap Manager/HR/Store Manager, karena
--    penerbitan berlaku untuk seluruh toko.
--  - Approval: Manager, HR, dan Store Manager boleh memutuskan pengajuan
--    siapa pun (kecuali miliknya sendiri), termasuk lewat scan QR.
--    Wakil Team Leader (0002) tetap berlaku.
-- Aman dijalankan ulang.
-- =====================================================================

-- "Admin" = pengelola toko: Manager, HR, Store Manager.
create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('manager','hr','store_manager'), false)
$$;

create or replace function can_audit() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('hr','store_manager'), false)
$$;

drop policy if exists audit_read on audit_log;
create policy audit_read on audit_log for select to authenticated using (can_audit());

-- Team Leader melihat jadwal bawahannya walau bulan itu belum terbit.
drop policy if exists schedules_read on schedules;
create policy schedules_read on schedules for select to authenticated using (
  employee_id in (select visible_emp_ids())
  and (is_admin()
       or employee_id in (select subordinate_ids(my_emp_id()))
       or exists (select 1 from schedule_months m
                   where m.month = date_trunc('month', work_date)::date and m.status = 'published'))
);

create or replace function my_profile() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v employees; v_sup employees; w record;
begin
  select * into v from employees where user_id = auth.uid() and active;
  if not found then return null; end if;
  select * into v_sup from employees where id = v.supervisor_id;
  select * into w from shift_window(v.id, local_today());
  return jsonb_build_object(
    'id', v.id, 'nik', v.nik, 'name', v.name, 'role', v.role, 'role_label', role_label(v.role),
    'department', v.department, 'qr_token', v.qr_token, 'leave_quota', v.leave_quota,
    'leave_used', leave_used(v.id, extract(year from local_today())::int),
    'supervisor', case when v_sup.id is null then null else jsonb_build_object('id', v_sup.id, 'name', v_sup.name, 'role_label', role_label(v_sup.role)) end,
    'has_subordinates', exists (select 1 from employees where supervisor_id = v.id and active),
    'is_admin', v.role in ('manager','hr','store_manager'),
    'can_audit', v.role in ('hr','store_manager'),
    'can_edit_schedule', v.role in ('team_leader','manager','hr','store_manager'),
    'today', local_today(),
    'today_shift', case when w.shift_code is null then null else jsonb_build_object('code', w.shift_code, 'name', w.shift_name, 'start', w.t_start, 'end', w.t_end, 'is_work', w.is_work) end
  );
end $$;

create or replace function hr_save_employee(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_me employees; v_old employees; v_id uuid := nullif(p->>'id','')::uuid;
  v_role role_t := coalesce(nullif(p->>'role',''),'staff')::role_t;
  v_sup uuid := nullif(p->>'supervisor_id','')::uuid; v_sup_role role_t;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  if v_me.id is null or v_me.role not in ('manager','hr','store_manager') then raise exception 'Hanya Manager, HR, atau Store Manager'; end if;
  if v_id is not null then
    select * into v_old from employees where id = v_id for update;
    if not found then raise exception 'Karyawan tidak ditemukan'; end if;
  end if;
  if v_me.role <> 'store_manager' and (v_role = 'store_manager' or v_old.role = 'store_manager') then
    raise exception 'Hanya Store Manager yang bisa mengubah data Store Manager';
  end if;
  if v_id = v_me.id and v_role <> v_me.role then raise exception 'Anda tidak bisa mengubah peran sendiri'; end if;
  if v_id = v_me.id and coalesce((p->>'active')::boolean, true) = false then raise exception 'Anda tidak bisa menonaktifkan diri sendiri'; end if;
  if v_sup is not null then
    select role into v_sup_role from employees where id = v_sup and active;
    if v_sup_role is null then raise exception 'Atasan tidak ditemukan / nonaktif'; end if;
    if role_level(v_sup_role) <= role_level(v_role) then
      raise exception 'Atasan harus berperan lebih tinggi (%) dari karyawan (%)', role_label(v_sup_role), role_label(v_role);
    end if;
    if v_id is not null and (v_sup = v_id or v_sup in (select subordinate_ids(v_id))) then
      raise exception 'Atasan tidak boleh bawahan dari karyawan ini';
    end if;
  elsif v_role <> 'store_manager' then
    raise exception 'Pilih atasan langsung (yang akan menyetujui pengajuannya)';
  end if;

  if v_id is null then
    insert into employees(nik, name, role, department, supervisor_id, leave_quota)
    values (trim(p->>'nik'), trim(p->>'name'), v_role, nullif(trim(p->>'department'),''), v_sup,
            coalesce(nullif(p->>'leave_quota','')::int, 12))
    returning id into v_id;
    perform audit('Menambah karyawan', jsonb_build_object('nik', p->>'nik', 'nama', p->>'name', 'peran', role_label(v_role)));
  else
    update employees set nik = trim(p->>'nik'), name = trim(p->>'name'), role = v_role,
      department = nullif(trim(p->>'department'),''), supervisor_id = v_sup,
      leave_quota = coalesce(nullif(p->>'leave_quota','')::int, leave_quota),
      active = coalesce((p->>'active')::boolean, active)
    where id = v_id;
    perform audit('Mengubah data karyawan', jsonb_build_object('nik', p->>'nik', 'nama', p->>'name', 'peran', role_label(v_role), 'aktif', coalesce((p->>'active')::boolean, true)));
  end if;
  return v_id;
exception when unique_violation then
  raise exception 'NIK % sudah dipakai karyawan lain', p->>'nik';
end $$;

-- Team Leader hanya boleh mengubah jadwal bawahannya; pengelola toko semua karyawan.
create or replace function hr_set_schedules(p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare it jsonb; n int := 0; v_me uuid := my_emp_id(); v_old text; v_new text; v_date date; v_emp uuid; v_pub boolean;
        v_admin boolean := is_admin();
begin
  if not v_admin and coalesce(my_role() <> 'team_leader', true) then
    raise exception 'Hanya Team Leader, Manager, HR, atau Store Manager';
  end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_emp := (it->>'employee_id')::uuid; v_date := (it->>'work_date')::date; v_new := nullif(it->>'shift_code','');
    if not v_admin and v_emp not in (select subordinate_ids(v_me)) then
      raise exception 'Team Leader hanya bisa mengubah jadwal anggota timnya';
    end if;
    select shift_code into v_old from schedules where employee_id = v_emp and work_date = v_date;
    continue when v_old is not distinct from v_new;
    if v_new is null then
      delete from schedules where employee_id = v_emp and work_date = v_date;
    else
      insert into schedules(employee_id, work_date, shift_code, updated_by) values (v_emp, v_date, v_new, v_me)
      on conflict (employee_id, work_date) do update set shift_code = excluded.shift_code, updated_at = now(), updated_by = v_me;
    end if;
    n := n + 1;
    select status = 'published' into v_pub from schedule_months where month = date_trunc('month', v_date)::date;
    if coalesce(v_pub, false) then
      perform audit('Mengubah jadwal yang sudah terbit', jsonb_build_object(
        'nama', (select name from employees where id = v_emp), 'tanggal', v_date, 'dari', v_old, 'menjadi', v_new));
    end if;
  end loop;
  return n;
end $$;

-- Approval: Manager, HR, dan Store Manager boleh memutuskan pengajuan siapa pun.
create or replace function decide_as(r requests, p_me uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare v_appr employees; v_me employees;
begin
  if p_me is null or r.status <> 'pending' or p_me = r.employee_id then return null; end if;
  select * into v_me from employees where id = p_me and active;
  if v_me.id is null then return null; end if;
  if v_me.role in ('manager','hr','store_manager') then return 'final'; end if;
  select * into v_appr from employees where id = r.approver_id;

  -- Tahap 2 (setelah wakil): hanya Manager/HR/Store Manager, sudah ditangani di atas.
  if r.delegate_id is not null then return null; end if;

  if p_me = r.approver_id then return 'final'; end if;
  if v_appr.id is null then
    return case when p_me = (select supervisor_id from employees where id = r.employee_id) then 'final' end;
  end if;
  if v_appr.role = 'team_leader' and v_me.role = 'team_leader' and approver_unavailable(r) then return 'wakil'; end if;
  return null;
end $$;

revoke execute on function can_audit(), decide_as(requests, uuid) from public, anon, authenticated;
grant execute on function can_audit() to authenticated;
