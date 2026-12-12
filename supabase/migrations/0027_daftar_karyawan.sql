-- Pendaftaran mandiri karyawan yang QR-nya belum dikenal / belum punya QR.
-- Form publik (tanpa login) → menunggu verifikasi atasan langsung, atasan di atasnya, HR, atau Store Manager.
-- Cukup satu yang memproses; permintaan otomatis selesai untuk yang lain.

create table if not exists emp_registrations (
  id            uuid primary key default gen_random_uuid(),
  token         text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  nik           text not null check (nik ~ '^[A-Za-z0-9._-]{3,30}$'),
  name          text not null check (length(trim(name)) between 2 and 80),
  department    text not null,
  role          role_t not null check (role in ('staff','team_leader')),
  zone          text,
  brand         text,
  category      text,
  supervisor_id uuid references employees(id) on delete set null,
  from_scan     boolean not null default false,
  status        text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by    uuid references employees(id) on delete set null,
  decided_at    timestamptz,
  reason        text,
  employee_id   uuid references employees(id) on delete set null,
  created_at    timestamptz not null default now()
);
create unique index if not exists emp_reg_pending_nik on emp_registrations(upper(nik)) where status = 'pending';
create index if not exists emp_reg_status_idx on emp_registrations(status, created_at desc);
create index if not exists emp_reg_sup_idx on emp_registrations(supervisor_id);
create index if not exists emp_reg_dec_idx on emp_registrations(decided_by);
create index if not exists emp_reg_emp_idx on emp_registrations(employee_id);
create index if not exists scan_log_unknown_raw_idx on scan_log(upper(raw), scanned_at) where kind = 'tidak_dikenal';
alter table emp_registrations enable row level security;
revoke all on emp_registrations from anon, authenticated;

-- Bagian yang boleh daftar sendiri + isian otomatis (sama dengan pola data karyawan yang ada).
create or replace function reg_auto_(p_dept text, p_role role_t) returns jsonb
language sql immutable set search_path = public as $$
  select case p_dept
    when 'Sales'  then jsonb_build_object('zone', null, 'brand', null, 'category', 'COMMERCIAL')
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

create or replace function reg_sales_zones_() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(z order by z ~ '^ZONA' desc, z), array['ZONA 1','ZONA 2','ZONA 3','ZONA 4','ZONA 5','MOBILE','PROJECT'])
    from (select distinct zone z from employees where active and department = 'Sales' and zone is not null) x
$$;
revoke execute on function reg_sales_zones_() from public, anon, authenticated;

-- Validasi + normalisasi satu isian (dipakai saat kirim dan saat koreksi pemverifikasi).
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
    v_b := regexp_replace(trim(coalesce(p->>'brand', '')), '\s+', ' ', 'g');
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

-- Siapa yang boleh memverifikasi: atasan dipilih + atasan-atasannya + HR + Store Manager.
create or replace function reg_verifiers_(p_sup uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select p_sup where p_sup is not null
  union select ancestor_ids(p_sup) where p_sup is not null
  union select id from employees where active and not lp_pintu and role in ('hr','store_manager')
$$;
revoke execute on function reg_verifiers_(uuid) from public, anon, authenticated;

create or replace function reg_can_(p_viewer uuid, p_sup uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from reg_verifiers_(p_sup) v where v = p_viewer)
$$;
revoke execute on function reg_can_(uuid, uuid) from public, anon, authenticated;

-- ===== Publik (tanpa login) =====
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
                          from (select brand b, count(*) n from employees where active and department = 'Sales' and brand is not null group by brand) x), '[]'),
    'supervisors', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'department', department, 'zone', zone, 'role', role)
                                  order by role, department, name)
                               from employees where active and not lp_pintu and coalesce(department, '') <> 'TEST'
                                and role in ('team_leader','manager','store_manager')), '[]'))
$$;
grant execute on function reg_options() to anon, authenticated;

create or replace function reg_check(p_nik text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v text := upper(trim(coalesce(p_nik, ''))); st text := 'baru';
begin
  if v !~ '^[A-Z0-9._-]{3,30}$' then return jsonb_build_object('state', 'tidak_valid'); end if;
  if exists (select 1 from employees where upper(nik) = v) then st := 'terdaftar';
  elsif exists (select 1 from emp_registrations where upper(nik) = v and status = 'pending') then st := 'menunggu';
  end if;
  return jsonb_build_object('state', st);
end $$;
grant execute on function reg_check(text) to anon, authenticated;

create or replace function reg_submit(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r emp_registrations; v uuid;
begin
  if (select count(*) from emp_registrations where created_at > now() - interval '10 minutes') >= 20 then
    raise exception 'Terlalu banyak pendaftaran dalam waktu singkat. Coba lagi beberapa menit lagi.'; end if;
  r := reg_norm_(p);
  if exists (select 1 from employees where upper(nik) = r.nik) then
    raise exception 'NIK % sudah terdaftar. Aktifkan akun atau hubungi HR.', r.nik; end if;
  if exists (select 1 from emp_registrations where upper(nik) = r.nik and status = 'pending') then
    raise exception 'NIK % sudah mendaftar dan sedang menunggu verifikasi.', r.nik; end if;
  r.from_scan := exists (select 1 from scan_log where kind = 'tidak_dikenal' and upper(raw) = r.nik and scanned_at > now() - interval '7 days');
  insert into emp_registrations(nik, name, department, role, zone, brand, category, supervisor_id, from_scan)
  values (r.nik, r.name, r.department, r.role, r.zone, r.brand, r.category, r.supervisor_id, r.from_scan)
  returning * into r;
  for v in select * from reg_verifiers_(r.supervisor_id) loop
    perform push_enqueue(v, 'approval', 'Pendaftaran karyawan baru',
      r.name || ' · ' || r.department || ' · NIK ' || r.nik ||
      case when v = r.supervisor_id then ' memilih Anda sebagai atasan.' else ' minta verifikasi.' end || ' Ketuk untuk verifikasi.',
      '#/pendaftaran?id=' || r.id);
  end loop;
  return jsonb_build_object('token', r.token);
end $$;
grant execute on function reg_submit(jsonb) to anon, authenticated;

create or replace function reg_status(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r emp_registrations; e employees; v_code text;
begin
  select * into r from emp_registrations where token = p_token;
  if r.id is null then return null; end if;
  if r.status = 'approved' then
    select * into e from employees where id = r.employee_id;
    if e.user_id is null and e.activation_code is not null and e.activation_expires > now() then v_code := e.activation_code; end if;
  end if;
  return jsonb_build_object('status', r.status, 'nik', r.nik, 'name', r.name, 'department', r.department, 'role', r.role,
    'role_label', role_label(r.role), 'zone', r.zone, 'brand', r.brand, 'category', r.category, 'created_at', r.created_at,
    'supervisor', (select name from employees where id = r.supervisor_id),
    'decided_at', r.decided_at, 'reason', r.reason,
    'decided_by', (select name || ' (' || role_label(role) || ')' from employees where id = r.decided_by),
    'qr', case when r.status = 'approved' and e.active then e.qr_token end,
    'has_account', e.user_id is not null, 'code', v_code);
end $$;
grant execute on function reg_status(text) to anon, authenticated;

-- ===== Pemverifikasi (login) =====
create or replace function reg_row_(r emp_registrations, p_photo boolean default false) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(r) - 'token' || jsonb_build_object(
    'role_label', role_label(r.role),
    'supervisor', (select name from employees where id = r.supervisor_id),
    'decided_by_name', (select name || ' (' || role_label(role) || ')' from employees where id = r.decided_by),
    'scans', (select count(*) from scan_log where kind = 'tidak_dikenal' and upper(raw) = upper(r.nik) and scanned_at > r.created_at - interval '7 days'),
    'first_scan', (select min(scanned_at) from scan_log where kind = 'tidak_dikenal' and upper(raw) = upper(r.nik) and scanned_at > r.created_at - interval '7 days'),
    'photo', case when p_photo then (select photo from scan_log where kind = 'tidak_dikenal' and upper(raw) = upper(r.nik) and photo is not null
                                       and scanned_at > r.created_at - interval '7 days' order by scanned_at desc limit 1) end)
$$;
revoke execute on function reg_row_(emp_registrations, boolean) from public, anon, authenticated;

create or replace function reg_list(p_status text default 'pending') returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(reg_row_(r) order by r.created_at desc), '[]')
    from emp_registrations r
   where (case when p_status = 'pending' then r.status = 'pending' else r.status <> 'pending' and r.created_at > now() - interval '30 days' end)
     and reg_can_(my_emp_id(), r.supervisor_id)
$$;
revoke execute on function reg_list(text) from public, anon;
grant execute on function reg_list(text) to authenticated;

create or replace function reg_pending_count() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from emp_registrations r where r.status = 'pending' and reg_can_(my_emp_id(), r.supervisor_id)
$$;
revoke execute on function reg_pending_count() from public, anon;
grant execute on function reg_pending_count() to authenticated;

create or replace function reg_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r emp_registrations;
begin
  select * into r from emp_registrations where id = p_id;
  if r.id is null then raise exception 'Pendaftaran tidak ditemukan'; end if;
  if not reg_can_(my_emp_id(), r.supervisor_id) and r.decided_by is distinct from my_emp_id() then
    raise exception 'Pendaftaran ini bukan untuk Anda verifikasi'; end if;
  return reg_row_(r, true);
end $$;
revoke execute on function reg_get(uuid) from public, anon;
grant execute on function reg_get(uuid) to authenticated;

create or replace function reg_decide(p_id uuid, p_ok boolean, p_card text default null, p_fix jsonb default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_me employees; r emp_registrations; n emp_registrations; v_emp uuid; v uuid; s record; v_by text;
begin
  select * into v_me from employees where id = my_emp_id() and active;
  if v_me.id is null then raise exception 'Akun tidak dikenal'; end if;
  select * into r from emp_registrations where id = p_id for update;
  if r.id is null then raise exception 'Pendaftaran tidak ditemukan'; end if;
  if r.status <> 'pending' then
    select name into v_by from employees where id = r.decided_by;
    raise exception 'Sudah diproses oleh % (%)', coalesce(v_by, '-'), case when r.status = 'approved' then 'disetujui' else 'ditolak' end;
  end if;
  if not reg_can_(v_me.id, r.supervisor_id) then raise exception 'Pendaftaran ini bukan untuk Anda verifikasi'; end if;
  if v_me.role not in ('hr','store_manager') then
    if p_card is null or (select id from emp_by_qr(p_card) limit 1) is distinct from v_me.id then
      raise exception 'ID card tidak cocok. Scan ID card milik Anda sendiri.'; end if;
  end if;

  if p_ok then
    -- koreksi pemverifikasi (NIK tidak bisa diubah)
    n := reg_norm_(jsonb_build_object('nik', r.nik, 'name', r.name, 'department', r.department, 'role', r.role, 'zone', r.zone,
                                      'brand', r.brand, 'supervisor_id', r.supervisor_id) || coalesce(p_fix - 'nik', '{}'));
    if exists (select 1 from employees where upper(nik) = upper(r.nik)) then
      raise exception 'NIK % sudah ada di data karyawan', r.nik; end if;
    insert into employees(nik, name, role, department, zone, brand, category, supervisor_id)
    values (r.nik, n.name, n.role, n.department, n.zone, n.brand, n.category, n.supervisor_id) returning id into v_emp;
    perform issue_code_(v_emp, interval '14 days');
    -- scan pertama hari ini (QR belum dikenal) dicatat sebagai absen masuk
    select * into s from scan_log where kind = 'tidak_dikenal' and upper(raw) = upper(r.nik)
       and (scanned_at at time zone 'Asia/Jakarta')::date = local_today() order by scanned_at limit 1;
    if s.id is not null then
      begin
        perform attendance_punch(v_emp, s.scanned_at, null, s.photo, s.by_emp);
        update scan_log set note = coalesce(note || ' · ', '') || 'Terdaftar kemudian: ' || n.name where id = s.id;
      exception when others then null;
      end;
    end if;
    update emp_registrations set status = 'approved', decided_by = v_me.id, decided_at = now(), employee_id = v_emp,
      name = n.name, department = n.department, role = n.role, zone = n.zone, brand = n.brand, category = n.category,
      supervisor_id = n.supervisor_id
     where id = r.id;
    perform audit('Pendaftaran karyawan disetujui', jsonb_build_object('nik', r.nik, 'nama', n.name, 'bagian', n.department,
      'jabatan', n.role, 'zona', n.zone, 'brand', n.brand, 'koreksi', p_fix));
  else
    update emp_registrations set status = 'rejected', decided_by = v_me.id, decided_at = now(), reason = nullif(trim(p_reason), '')
     where id = r.id;
    perform audit('Pendaftaran karyawan ditolak', jsonb_build_object('nik', r.nik, 'nama', r.name, 'alasan', p_reason));
  end if;

  -- notifikasi di HP pemverifikasi lain diganti (tag sama) menjadi "sudah diproses", tanpa bunyi
  for v in select employee_id from push_outbox where url = '#/pendaftaran?id=' || r.id and kind = 'approval' and employee_id <> v_me.id loop
    insert into push_outbox(employee_id, kind, title, body, url)
    values (v, 'selesai', 'Pendaftaran sudah diproses',
            r.name || ' sudah ' || case when p_ok then 'disetujui' else 'ditolak' end || ' oleh ' || v_me.name || '.', '#/pendaftaran?id=' || r.id);
  end loop;
  return jsonb_build_object('ok', true, 'employee_id', v_emp);
end $$;
revoke execute on function reg_decide(uuid, boolean, text, jsonb, text) from public, anon;
grant execute on function reg_decide(uuid, boolean, text, jsonb, text) to authenticated;
