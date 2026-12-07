-- 0006: Zona, Brand, dan Kategori di data karyawan (permintaan Erik, 7 Des 2026).
-- Ketiganya teks bebas seperti Bagian, diisi dari daftar di form data awal. Boleh kosong.
alter table employees add column zone text, add column brand text, add column category text;
alter table employees add constraint employees_zone_len check (char_length(zone) <= 40),
  add constraint employees_brand_len check (char_length(brand) <= 40),
  add constraint employees_category_len check (char_length(category) <= 40);
grant select (zone, brand, category) on employees to authenticated;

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
    insert into employees(nik, name, role, department, zone, brand, category, supervisor_id, leave_quota)
    values (trim(p->>'nik'), trim(p->>'name'), v_role, nullif(trim(p->>'department'),''),
            nullif(trim(p->>'zone'),''), nullif(trim(p->>'brand'),''), nullif(trim(p->>'category'),''), v_sup,
            coalesce(nullif(p->>'leave_quota','')::int, 12))
    returning id into v_id;
    perform audit('Menambah karyawan', jsonb_build_object('nik', p->>'nik', 'nama', p->>'name', 'peran', role_label(v_role)));
  else
    update employees set nik = trim(p->>'nik'), name = trim(p->>'name'), role = v_role,
      department = nullif(trim(p->>'department'),''), supervisor_id = v_sup,
      zone = case when p ? 'zone' then nullif(trim(p->>'zone'),'') else zone end,
      brand = case when p ? 'brand' then nullif(trim(p->>'brand'),'') else brand end,
      category = case when p ? 'category' then nullif(trim(p->>'category'),'') else category end,
      leave_quota = coalesce(nullif(p->>'leave_quota','')::int, leave_quota),
      active = coalesce((p->>'active')::boolean, active)
    where id = v_id;
    perform audit('Mengubah data karyawan', jsonb_build_object('nik', p->>'nik', 'nama', p->>'name', 'peran', role_label(v_role), 'aktif', coalesce((p->>'active')::boolean, true)));
  end if;
  return v_id;
exception when unique_violation then
  raise exception 'NIK % sudah dipakai karyawan lain', p->>'nik';
end $$;
