-- Sales Team Leader: brand otomatis "Team Leader Comm" (sesuai data karyawan); daftar brand hanya brand staff.

create or replace function reg_auto_(p_dept text, p_role role_t) returns jsonb
language sql immutable set search_path = public as $$
  select case p_dept
    when 'Sales'  then jsonb_build_object('zone', null, 'category', 'COMMERCIAL',
                         'brand', case when p_role = 'team_leader' then 'Team Leader Comm' end)
    when 'Kasir'  then jsonb_build_object('zone', 'Cashier', 'category', 'FRONT',
                         'brand', case when p_role = 'team_leader' then 'Cashier Team Leader' else 'Staff Cashier' end)
    when 'CS-PnD' then jsonb_build_object('zone', 'Cspnd', 'category', 'FRONT',
                         'brand', case when p_role = 'team_leader' then 'Cspnd Team Leader' else 'Staff Cspnd' end)
    when 'Gudang' then jsonb_build_object('zone', 'Warehouse', 'category', 'BACK',
                         'brand', case when p_role = 'team_leader' then 'Store Warehouse Team Leader' else 'Store Warehouse Staff' end)
    when 'Admin'  then jsonb_build_object('zone', 'Admin', 'category', 'BACK',
                         'brand', case when p_role = 'team_leader' then 'Store Administration Team Leader' else 'Store Administration' end)
    when 'LP'     then jsonb_build_object('zone', null, 'brand', null, 'category', null)
  end
$$;
revoke execute on function reg_auto_(text, role_t) from public, anon, authenticated;

create or replace function reg_norm_(p jsonb) returns emp_registrations
language plpgsql stable security definer set search_path = public as $$
declare r emp_registrations; a jsonb; s employees; v_b text;
begin
  r.nik := upper(trim(coalesce(p->>'nik', '')));
  r.name := regexp_replace(trim(coalesce(p->>'name', '')), '\s+', ' ', 'g');
  r.department := trim(coalesce(p->>'department', ''));
  if r.nik !~ '^[A-Z0-9._-]{3,30}$' then raise exception 'NIK tidak valid (3–30 huruf/angka, tanpa spasi)'; end if;
  if length(r.name) < 2 or length(r.name) > 80 then raise exception 'Isi nama karyawan (2–80 huruf)'; end if;
  if coalesce(p->>'role', '') not in ('staff','team_leader') then raise exception 'Pilih jabatan'; end if;
  r.role := (p->>'role')::role_t;
  a := reg_auto_(r.department, r.role);
  if a is null then raise exception 'Pilih bagian'; end if;
  r.category := a->>'category';
  if r.department = 'Sales' then
    r.zone := trim(coalesce(p->>'zone', ''));
    if not (r.zone = any(reg_sales_zones_())) then raise exception 'Pilih zona'; end if;
    v_b := regexp_replace(trim(coalesce(a->>'brand', p->>'brand', '')), '\s+', ' ', 'g');
    if length(v_b) < 1 or length(v_b) > 60 then raise exception 'Pilih atau tulis brand'; end if;
    -- samakan penulisan dengan brand yang sudah ada (mis. "toto" → "TOTO")
    select e.brand into r.brand from employees e where e.active and e.department = 'Sales' and lower(e.brand) = lower(v_b)
     group by e.brand order by count(*) desc limit 1;
    r.brand := coalesce(r.brand, v_b);
  else
    r.zone := a->>'zone'; r.brand := a->>'brand';
  end if;
  begin r.supervisor_id := nullif(p->>'supervisor_id', '')::uuid; exception when others then r.supervisor_id := null; end;
  select * into s from employees where id = r.supervisor_id and active and not lp_pintu and role in ('team_leader','manager','store_manager');
  if s.id is null then raise exception 'Pilih atasan langsung'; end if;
  return r;
end $$;
revoke execute on function reg_norm_(jsonb) from public, anon, authenticated;

create or replace function reg_options() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'departments', jsonb_build_array('Sales','Kasir','CS-PnD','Gudang','Admin','LP'),
    'auto', jsonb_build_object(
       'Sales', jsonb_build_object('staff', reg_auto_('Sales','staff'), 'team_leader', reg_auto_('Sales','team_leader')),
       'Kasir', jsonb_build_object('staff', reg_auto_('Kasir','staff'), 'team_leader', reg_auto_('Kasir','team_leader')),
       'CS-PnD', jsonb_build_object('staff', reg_auto_('CS-PnD','staff'), 'team_leader', reg_auto_('CS-PnD','team_leader')),
       'Gudang', jsonb_build_object('staff', reg_auto_('Gudang','staff'), 'team_leader', reg_auto_('Gudang','team_leader')),
       'Admin', jsonb_build_object('staff', reg_auto_('Admin','staff'), 'team_leader', reg_auto_('Admin','team_leader')),
       'LP', jsonb_build_object('staff', reg_auto_('LP','staff'), 'team_leader', reg_auto_('LP','team_leader'))),
    'zones', to_jsonb(reg_sales_zones_()),
    'brands', coalesce((select jsonb_agg(jsonb_build_object('brand', b, 'n', n) order by b)
                          from (select brand b, count(*) n from employees where active and department = 'Sales' and role = 'staff' and brand is not null group by brand) x), '[]'),
    'supervisors', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'department', department, 'zone', zone, 'role', role)
                                  order by role, department, name)
                               from employees where active and not lp_pintu and coalesce(department, '') <> 'TEST'
                                and role in ('team_leader','manager','store_manager')), '[]'))
$$;
grant execute on function reg_options() to anon, authenticated;
