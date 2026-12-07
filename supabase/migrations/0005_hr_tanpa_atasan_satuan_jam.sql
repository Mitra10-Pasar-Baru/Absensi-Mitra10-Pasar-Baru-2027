-- =====================================================================
-- Revisi Erik (7 Des 2026)
--  1. HR toko melapor ke Head Office, jadi boleh tanpa atasan di sistem.
--     Pengajuan HR tetap langsung berlaku (0002).
--  2. Satuan jam: atasan dianggap berhalangan setelah N jam (awal 2),
--     QR pengajuan berlaku N jam (awal 5).
-- Aman dijalankan ulang.
-- =====================================================================

insert into settings(key, value, label) values
  ('escalate_hours',   coalesce((select (value::int * 24)::text from settings where key = 'escalate_days' and value <> '2'), '2'),
                       'Atasan dianggap berhalangan bila belum merespons setelah (jam)'),
  ('request_qr_hours', '5', 'Masa berlaku QR pengajuan (jam)')
on conflict (key) do nothing;
delete from settings where key in ('escalate_days', 'request_qr_minutes');

create or replace function approver_unavailable(r requests) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v employees;
begin
  select * into v from employees where id = r.approver_id;
  if v.id is null or not v.active then return true; end if;
  if now() - r.created_at > make_interval(hours => setting_int('escalate_hours', 2)) then return true; end if;
  return exists (select 1 from schedules where employee_id = v.id and work_date = local_today()
                   and shift_code in ('L','C','SK','I'));
end $$;

create or replace function request_qr(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v requests; v_h int := setting_int('request_qr_hours', 5);
begin
  update requests set qr_token = 'REQ-' || encode(extensions.gen_random_bytes(12), 'hex'),
                      qr_expires = now() + make_interval(hours => v_h)
   where id = p_id and employee_id = my_emp_id() and status = 'pending'
  returning * into v;
  if v.id is null then raise exception 'Pengajuan tidak ditemukan atau sudah diputuskan'; end if;
  return jsonb_build_object('token', v.qr_token, 'expires', v.qr_expires);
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
  elsif v_role not in ('store_manager','hr') then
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

revoke execute on function approver_unavailable(requests) from public, anon, authenticated;
