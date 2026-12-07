-- =====================================================================
-- Team Leader satu bagian (permintaan Erik, 7 Des 2026)
-- Bila satu bagian punya lebih dari satu Team Leader, setiap Team Leader
-- berwenang atas semua Staff di bagiannya kapan saja: menyetujui pengajuan,
-- melihat absen/jadwal/rekap, dan menyusun jadwal. Tidak perlu menunggu
-- Team Leader lain berhalangan. "Bagian" = kolom department yang sama.
-- Aturan wakil (0002) tetap berlaku untuk Team Leader dari bagian lain.
-- Aman dijalankan ulang.
-- =====================================================================

-- Anggota tim seorang karyawan: bawahan (langsung/tidak langsung), ditambah
-- seluruh Staff aktif di bagian yang sama bila ia Team Leader.
create or replace function team_ids(p_emp uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select subordinate_ids(p_emp)
  union
  select s.id from employees s join employees me on me.id = p_emp
   where me.role = 'team_leader' and me.department is not null
     and s.role = 'staff' and s.department = me.department and s.id <> me.id
$$;

create or replace function visible_emp_ids() returns setof uuid
language plpgsql stable security definer set search_path = public as $$
declare v_me uuid := my_emp_id();
begin
  if v_me is null then return; end if;
  if is_admin() then
    return query select id from employees;
  else
    return query select v_me union select team_ids(v_me);
  end if;
end $$;

drop policy if exists schedules_read on schedules;
create policy schedules_read on schedules for select to authenticated using (
  employee_id in (select visible_emp_ids())
  and (is_admin()
       or employee_id in (select team_ids(my_emp_id()))
       or exists (select 1 from schedule_months m
                   where m.month = date_trunc('month', work_date)::date and m.status = 'published'))
);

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
    if not v_admin and v_emp not in (select team_ids(v_me)) then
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

create or replace function decide_as(r requests, p_me uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare v_appr employees; v_me employees; v_emp employees;
begin
  if p_me is null or r.status <> 'pending' or p_me = r.employee_id then return null; end if;
  select * into v_me from employees where id = p_me and active;
  if v_me.id is null then return null; end if;
  if v_me.role in ('manager','hr','store_manager') then return 'final'; end if;

  -- Tahap 2 (setelah wakil): hanya Manager/HR/Store Manager, sudah ditangani di atas.
  if r.delegate_id is not null then return null; end if;

  if p_me = r.approver_id then return 'final'; end if;
  select * into v_emp from employees where id = r.employee_id;
  -- Team Leader satu bagian dengan Staff pemohon: berwenang kapan saja.
  if v_me.role = 'team_leader' and v_emp.role = 'staff' and v_me.department is not null
     and v_emp.department = v_me.department then return 'final'; end if;

  select * into v_appr from employees where id = r.approver_id;
  if v_appr.id is null then
    return case when p_me = v_emp.supervisor_id then 'final' end;
  end if;
  if v_appr.role = 'team_leader' and v_me.role = 'team_leader' and approver_unavailable(r) then return 'wakil'; end if;
  return null;
end $$;

-- Team Leader kedua di bagian (tanpa bawahan langsung) tetap mendapat menu approval & tim.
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
    'has_subordinates', exists (select 1 from team_ids(v.id) t join employees e on e.id = t where e.active),
    'is_admin', v.role in ('manager','hr','store_manager'),
    'can_audit', v.role in ('hr','store_manager'),
    'can_edit_schedule', v.role in ('team_leader','manager','hr','store_manager'),
    'today', local_today(),
    'today_shift', case when w.shift_code is null then null else jsonb_build_object('code', w.shift_code, 'name', w.shift_name, 'start', w.t_start, 'end', w.t_end, 'is_work', w.is_work) end
  );
end $$;

revoke execute on function team_ids(uuid), decide_as(requests, uuid) from public, anon, authenticated;
grant execute on function team_ids(uuid) to authenticated;
