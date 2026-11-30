-- =====================================================================
-- Absensi QR Karyawan · Mitra10 Pasar Baru
-- Skema database untuk Supabase (PostgreSQL).
-- Jalankan sekali di Supabase: SQL Editor → New query → tempel → Run.
-- Semua aturan akses ada di sini (Row Level Security + fungsi RPC),
-- jadi aplikasi di HP tidak bisa melewati batasan peran.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- Tipe & tabel
-- ---------------------------------------------------------------------
do $$ begin
  create type role_t as enum ('store_manager','manager','hr','team_leader','staff');
exception when duplicate_object then null; end $$;

do $$ begin
  create type req_type as enum ('tukar_jadwal','cuti','sakit','izin','koreksi_absen','lembur');
exception when duplicate_object then null; end $$;

do $$ begin
  create type req_status as enum ('pending','approved','rejected','cancelled');
exception when duplicate_object then null; end $$;

create table if not exists settings (
  key   text primary key,
  value text not null,
  label text
);

insert into settings(key, value, label) values
  ('grace_minutes',     '5', 'Toleransi telat (menit)'),
  ('duplicate_minutes', '2', 'Scan ganda diabaikan dalam (menit)'),
  ('escalate_days',     '2', 'Pengajuan naik ke atasan berikutnya setelah (hari)'),
  ('request_qr_minutes','5', 'Masa berlaku QR pengajuan (menit)'),
  ('photo_days',       '90', 'Foto scan disimpan selama (hari)')
on conflict (key) do nothing;

create table if not exists employees (
  id                 uuid primary key default gen_random_uuid(),
  nik                text not null unique check (nik ~ '^[A-Za-z0-9._-]{3,30}$'),
  name               text not null check (length(trim(name)) between 2 and 80),
  role               role_t not null default 'staff',
  department         text,
  supervisor_id      uuid references employees(id) on delete set null,
  user_id            uuid unique references auth.users(id) on delete set null,
  qr_token           text not null unique default ('M10-' || encode(extensions.gen_random_bytes(12), 'hex')),
  activation_code    text,
  activation_expires timestamptz,
  active             boolean not null default true,
  leave_quota        int not null default 12 check (leave_quota between 0 and 60),
  created_at         timestamptz not null default now(),
  check (supervisor_id is distinct from id)
);
create index if not exists employees_supervisor_idx on employees(supervisor_id);

create table if not exists shifts (
  code       text primary key check (code ~ '^[A-Z]{1,3}$'),
  name       text not null,
  start_time time,
  end_time   time,
  is_work    boolean not null default true,
  color      text not null default 'blue'
);

insert into shifts(code, name, start_time, end_time, is_work, color) values
  ('P',  'Pagi',  '07:00', '15:00', true,  'blue'),
  ('S',  'Siang', '13:00', '21:00', true,  'amber'),
  ('M',  'Malam', '21:00', '05:00', true,  'purple'),
  ('L',  'Libur', null,    null,    false, 'gray'),
  ('C',  'Cuti',  null,    null,    false, 'green'),
  ('SK', 'Sakit', null,    null,    false, 'red'),
  ('I',  'Izin',  null,    null,    false, 'teal')
on conflict (code) do nothing;

create table if not exists schedule_months (
  month        date primary key check (extract(day from month) = 1),
  status       text not null default 'draft' check (status in ('draft','published')),
  published_at timestamptz,
  published_by uuid references employees(id) on delete set null
);

create table if not exists schedules (
  employee_id uuid not null references employees(id) on delete cascade,
  work_date   date not null,
  shift_code  text not null references shifts(code) on update cascade,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references employees(id) on delete set null,
  primary key (employee_id, work_date)
);
create index if not exists schedules_date_idx on schedules(work_date);

create table if not exists kiosk_devices (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  token_hash text not null unique,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  last_seen  timestamptz
);

create table if not exists attendance (
  id            bigint generated always as identity primary key,
  employee_id   uuid not null references employees(id) on delete cascade,
  work_date     date not null,
  shift_code    text references shifts(code) on update cascade,
  check_in      timestamptz,
  check_out     timestamptz,
  late_minutes  int not null default 0,
  early_minutes int not null default 0,
  source        text not null default 'scan' check (source in ('scan','koreksi')),
  device_id     uuid references kiosk_devices(id) on delete set null,
  updated_at    timestamptz not null default now(),
  unique (employee_id, work_date)
);
create index if not exists attendance_date_idx on attendance(work_date);

-- Setiap scan di tablet (termasuk QR tidak dikenal) beserta foto kamera.
create table if not exists scan_log (
  id          bigint generated always as identity primary key,
  device_id   uuid references kiosk_devices(id) on delete set null,
  employee_id uuid references employees(id) on delete cascade,
  scanned_at  timestamptz not null,
  kind        text not null check (kind in ('masuk','pulang','duplikat','tidak_dikenal','nonaktif')),
  photo       text,
  raw         text,
  received_at timestamptz not null default now()
);
create index if not exists scan_log_emp_idx on scan_log(employee_id, scanned_at desc);
create index if not exists scan_log_photo_idx on scan_log(scanned_at) where photo is not null;

create table if not exists requests (
  id           bigint generated always as identity primary key,
  employee_id  uuid not null references employees(id) on delete cascade,
  type         req_type not null,
  date_from    date not null,
  date_to      date not null,
  new_shift    text references shifts(code) on update cascade,
  corr_in      time,
  corr_out     time,
  reason       text not null,
  status       req_status not null default 'pending',
  approver_id  uuid references employees(id) on delete set null,
  decided_by   uuid references employees(id) on delete set null,
  decided_at   timestamptz,
  decided_via  text check (decided_via in ('scan','daftar')),
  note         text,
  qr_token     text unique,
  qr_expires   timestamptz,
  created_at   timestamptz not null default now(),
  check (date_to >= date_from)
);
create index if not exists requests_emp_idx on requests(employee_id, created_at desc);
create index if not exists requests_approver_idx on requests(approver_id) where status = 'pending';

create table if not exists audit_log (
  id       bigint generated always as identity primary key,
  at       timestamptz not null default now(),
  actor_id uuid references employees(id) on delete set null,
  actor    text not null,
  action   text not null,
  detail   jsonb
);
create index if not exists audit_at_idx on audit_log(at desc);

-- ---------------------------------------------------------------------
-- Fungsi bantu
-- ---------------------------------------------------------------------
create or replace function local_now() returns timestamp
language sql stable as $$ select now() at time zone 'Asia/Jakarta' $$;

create or replace function local_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Jakarta')::date $$;

create or replace function at_local(d date, t time) returns timestamptz
language sql immutable as $$ select (d + t) at time zone 'Asia/Jakarta' $$;

create or replace function setting_int(p_key text, p_default int) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select value::int from settings where key = p_key), p_default)
$$;

create or replace function role_level(r role_t) returns int
language sql immutable as $$
  select case r when 'store_manager' then 5 when 'manager' then 4 when 'hr' then 3
                when 'team_leader' then 2 else 1 end
$$;

create or replace function role_label(r role_t) returns text
language sql immutable as $$
  select case r when 'store_manager' then 'Store Manager' when 'manager' then 'Manager'
                when 'hr' then 'HR' when 'team_leader' then 'Team Leader' else 'Staff' end
$$;

create or replace function my_emp_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from employees where user_id = auth.uid() and active
$$;

create or replace function my_role() returns role_t
language sql stable security definer set search_path = public as $$
  select role from employees where user_id = auth.uid() and active
$$;

-- HR dan Store Manager mengelola data karyawan, jadwal, tablet, dan rekap seluruh toko.
create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('hr','store_manager'), false)
$$;

create or replace function subordinate_ids(p_emp uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  with recursive t(id) as (
    select id from employees where supervisor_id = p_emp
    union
    select e.id from employees e join t on e.supervisor_id = t.id
  ) select id from t
$$;

create or replace function ancestor_ids(p_emp uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  with recursive t(id) as (
    select supervisor_id from employees where id = p_emp and supervisor_id is not null
    union
    select e.supervisor_id from employees e join t on e.id = t.id where e.supervisor_id is not null
  ) select id from t
$$;

-- Karyawan yang datanya boleh dilihat pengguna saat ini:
-- diri sendiri + bawahan (langsung maupun tidak langsung); HR/Store Manager: semua.
create or replace function visible_emp_ids() returns setof uuid
language plpgsql stable security definer set search_path = public as $$
declare v_me uuid := my_emp_id();
begin
  if v_me is null then return; end if;
  if is_admin() then
    return query select id from employees;
  else
    return query select v_me union select subordinate_ids(v_me);
  end if;
end $$;

create or replace function audit(p_action text, p_detail jsonb default null, p_actor text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := my_emp_id(); v_name text;
begin
  select name into v_name from employees where id = v_me;
  insert into audit_log(actor_id, actor, action, detail)
  values (v_me, coalesce(p_actor, v_name, 'Sistem'), p_action, p_detail);
end $$;

-- Jam mulai & selesai shift seorang karyawan pada tanggal tertentu (shift malam lewat tengah malam).
create or replace function shift_window(p_emp uuid, p_date date,
  out shift_code text, out shift_name text, out is_work boolean, out t_start timestamptz, out t_end timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare v shifts;
begin
  select s.* into v from schedules sc join shifts s on s.code = sc.shift_code
   where sc.employee_id = p_emp and sc.work_date = p_date;
  if not found then return; end if;
  shift_code := v.code; shift_name := v.name; is_work := v.is_work;
  if v.is_work and v.start_time is not null and v.end_time is not null then
    t_start := at_local(p_date, v.start_time);
    t_end   := at_local(p_date + case when v.end_time <= v.start_time then 1 else 0 end, v.end_time);
  end if;
end $$;

create or replace function minutes_between(a timestamptz, b timestamptz) returns int
language sql immutable as $$ select floor(extract(epoch from (b - a)) / 60)::int $$;

create or replace function leave_used(p_emp uuid, p_year int) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from schedules
   where employee_id = p_emp and shift_code = 'C'
     and extract(year from work_date) = p_year
$$;

create or replace function random_code(p_len int) returns text
language plpgsql volatile as $$
declare
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  b bytea := extensions.gen_random_bytes(p_len);
  r text := '';
begin
  for i in 0..p_len-1 loop
    r := r || substr(alphabet, (get_byte(b, i) % 32) + 1, 1);
  end loop;
  return r;
end $$;

-- ---------------------------------------------------------------------
-- Row Level Security: hanya baca; semua penulisan lewat fungsi di bawah.
-- ---------------------------------------------------------------------
alter table settings        enable row level security;
alter table employees       enable row level security;
alter table shifts          enable row level security;
alter table schedule_months enable row level security;
alter table schedules       enable row level security;
alter table kiosk_devices   enable row level security;
alter table attendance      enable row level security;
alter table scan_log        enable row level security;
alter table requests        enable row level security;
alter table audit_log       enable row level security;

drop policy if exists settings_read on settings;
create policy settings_read on settings for select to authenticated using (true);
drop policy if exists settings_write on settings;
create policy settings_write on settings for update to authenticated using (is_admin()) with check (is_admin());

drop policy if exists employees_read on employees;
create policy employees_read on employees for select to authenticated using (
  id in (select visible_emp_ids()) or id in (select ancestor_ids(my_emp_id()))
);

drop policy if exists shifts_read on shifts;
create policy shifts_read on shifts for select to authenticated using (true);
drop policy if exists shifts_write on shifts;
create policy shifts_write on shifts for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists months_read on schedule_months;
create policy months_read on schedule_months for select to authenticated using (true);

-- Jadwal: karyawan hanya melihat jadwal yang sudah diterbitkan.
drop policy if exists schedules_read on schedules;
create policy schedules_read on schedules for select to authenticated using (
  employee_id in (select visible_emp_ids())
  and (is_admin() or exists (select 1 from schedule_months m
        where m.month = date_trunc('month', work_date)::date and m.status = 'published'))
);

drop policy if exists devices_read on kiosk_devices;
create policy devices_read on kiosk_devices for select to authenticated using (is_admin());

drop policy if exists attendance_read on attendance;
create policy attendance_read on attendance for select to authenticated using (employee_id in (select visible_emp_ids()));

drop policy if exists scanlog_read on scan_log;
create policy scanlog_read on scan_log for select to authenticated using (
  is_admin() or employee_id in (select visible_emp_ids())
);

drop policy if exists requests_read on requests;
create policy requests_read on requests for select to authenticated using (employee_id in (select visible_emp_ids()));

drop policy if exists audit_read on audit_log;
create policy audit_read on audit_log for select to authenticated using (is_admin());

-- Hak tabel: anon tidak boleh apa pun; authenticated hanya SELECT (dibatasi RLS).
revoke all on all tables in schema public from anon, authenticated;
grant select on settings, shifts, schedule_months, schedules, attendance, scan_log, requests, audit_log to authenticated;
grant update (value) on settings to authenticated;
grant insert, update, delete on shifts to authenticated;
grant select (id, name, active, created_at, last_seen) on kiosk_devices to authenticated;
-- Kode QR & kode aktivasi tidak bisa dibaca langsung; hanya lewat fungsi.
grant select (id, nik, name, role, department, supervisor_id, active, leave_quota, created_at) on employees to authenticated;

-- ---------------------------------------------------------------------
-- Akun: aktivasi karyawan & profil
-- ---------------------------------------------------------------------

-- Dijalankan SEKALI oleh pemilik di SQL Editor untuk membuat akun Store Manager pertama.
create or replace function bootstrap_store_manager(p_nik text, p_name text) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text := random_code(8);
begin
  if exists (select 1 from employees where role = 'store_manager') then
    raise exception 'Store Manager sudah ada. Gunakan menu Karyawan di aplikasi.';
  end if;
  insert into employees(nik, name, role, department, activation_code, activation_expires)
  values (trim(p_nik), trim(p_name), 'store_manager', 'Manajemen', v_code, now() + interval '7 days');
  insert into audit_log(actor, action, detail) values ('Sistem', 'Membuat akun Store Manager pertama', jsonb_build_object('nik', p_nik, 'nama', p_name));
  return v_code;
end $$;

create or replace function check_activation(p_nik text, p_code text) returns text
language plpgsql security definer set search_path = public as $$
declare v employees;
begin
  select * into v from employees where nik = trim(p_nik) and active;
  if not found or v.activation_code is null or v.activation_code <> upper(trim(p_code))
     or v.activation_expires < now() then
    raise exception 'NIK atau kode aktivasi salah / sudah kedaluwarsa. Minta kode baru ke HR.';
  end if;
  return v.name;
end $$;

create or replace function claim_account(p_nik text, p_code text) returns text
language plpgsql security definer set search_path = public as $$
declare v employees;
begin
  if auth.uid() is null then raise exception 'Belum login'; end if;
  perform check_activation(p_nik, p_code);
  select * into v from employees where nik = trim(p_nik) for update;
  if exists (select 1 from employees where user_id = auth.uid() and id <> v.id) then
    raise exception 'Akun ini sudah terhubung ke karyawan lain';
  end if;
  update employees set user_id = auth.uid(), activation_code = null, activation_expires = null where id = v.id;
  insert into audit_log(actor_id, actor, action) values (v.id, v.name, 'Mengaktifkan akun');
  return v.name;
end $$;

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
    'is_admin', v.role in ('hr','store_manager'),
    'today', local_today(),
    'today_shift', case when w.shift_code is null then null else jsonb_build_object('code', w.shift_code, 'name', w.shift_name, 'start', w.t_start, 'end', w.t_end, 'is_work', w.is_work) end
  );
end $$;

-- ---------------------------------------------------------------------
-- HR / Store Manager: kelola karyawan
-- ---------------------------------------------------------------------
create or replace function hr_save_employee(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_me employees; v_old employees; v_id uuid := nullif(p->>'id','')::uuid;
  v_role role_t := coalesce(nullif(p->>'role',''),'staff')::role_t;
  v_sup uuid := nullif(p->>'supervisor_id','')::uuid; v_sup_role role_t;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  if v_me.id is null or v_me.role not in ('hr','store_manager') then raise exception 'Hanya HR atau Store Manager'; end if;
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

-- Membuat kode aktivasi baru. Bila karyawan sudah punya akun (lupa kata sandi), akun lama dihapus
-- sehingga karyawan bisa membuat kata sandi baru dengan kode ini.
create or replace function hr_issue_activation(p_emp uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v employees; v_code text := random_code(8);
begin
  if not is_admin() then raise exception 'Hanya HR atau Store Manager'; end if;
  select * into v from employees where id = p_emp for update;
  if not found then raise exception 'Karyawan tidak ditemukan'; end if;
  if v.role = 'store_manager' and my_role() <> 'store_manager' then raise exception 'Hanya Store Manager'; end if;
  if v.user_id is not null then
    if v.user_id = auth.uid() then raise exception 'Tidak bisa mereset akun sendiri saat sedang login'; end if;
    delete from auth.users where id = v.user_id;
  end if;
  update employees set user_id = null, activation_code = v_code, activation_expires = now() + interval '7 days' where id = p_emp;
  perform audit('Membuat kode aktivasi', jsonb_build_object('nik', v.nik, 'nama', v.name, 'reset_akun', v.user_id is not null));
  return v_code;
end $$;

create or replace function hr_regenerate_qr(p_emp uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v employees;
begin
  if not is_admin() then raise exception 'Hanya HR atau Store Manager'; end if;
  update employees set qr_token = 'M10-' || encode(extensions.gen_random_bytes(12), 'hex') where id = p_emp returning * into v;
  perform audit('Mengganti QR karyawan (QR lama tidak berlaku)', jsonb_build_object('nik', v.nik, 'nama', v.name));
end $$;

create or replace function hr_employee_secrets(p_ids uuid[]) returns table(id uuid, qr_token text, has_account boolean, activation_pending boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Hanya HR atau Store Manager'; end if;
  return query select e.id, e.qr_token, e.user_id is not null,
    e.activation_code is not null and e.activation_expires > now()
    from employees e where e.id = any(p_ids);
end $$;

-- ---------------------------------------------------------------------
-- Jadwal bulanan
-- ---------------------------------------------------------------------
create or replace function hr_set_schedules(p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare it jsonb; n int := 0; v_me uuid := my_emp_id(); v_old text; v_new text; v_date date; v_emp uuid; v_pub boolean;
begin
  if not is_admin() then raise exception 'Hanya HR atau Store Manager'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_emp := (it->>'employee_id')::uuid; v_date := (it->>'work_date')::date; v_new := nullif(it->>'shift_code','');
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

-- Isi sel kosong di bulan p_month dengan pola 4 minggu sebelumnya (hari yang sama).
create or replace function hr_copy_pattern(p_month date) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not is_admin() then raise exception 'Hanya HR atau Store Manager'; end if;
  with days as (
    select d::date as d from generate_series(p_month, (p_month + interval '1 month' - interval '1 day'), interval '1 day') d
  ), src as (
    select e.id as emp, days.d, coalesce(
      (select shift_code from schedules where employee_id = e.id and work_date = days.d - 28),
      (select shift_code from schedules where employee_id = e.id and work_date = days.d - 35)) as code
    from employees e cross join days where e.active
  ), ins as (
    insert into schedules(employee_id, work_date, shift_code, updated_by)
    select emp, d, code from src where code is not null
    on conflict (employee_id, work_date) do nothing returning 1
  ) select count(*) into n from ins;
  perform audit('Mengisi jadwal dari pola bulan lalu', jsonb_build_object('bulan', to_char(p_month, 'YYYY-MM'), 'sel', n));
  return n;
end $$;

create or replace function hr_publish_month(p_month date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Hanya HR atau Store Manager'; end if;
  insert into schedule_months(month, status, published_at, published_by) values (p_month, 'published', now(), my_emp_id())
  on conflict (month) do update set status = 'published', published_at = now(), published_by = my_emp_id();
  perform audit('Menerbitkan jadwal', jsonb_build_object('bulan', to_char(p_month, 'YYYY-MM')));
end $$;

-- ---------------------------------------------------------------------
-- Tablet di pintu karyawan
-- ---------------------------------------------------------------------
create or replace function kiosk_register(p_name text) returns text
language plpgsql security definer set search_path = public as $$
declare v_token text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not is_admin() then raise exception 'Hanya HR atau Store Manager'; end if;
  insert into kiosk_devices(name, token_hash) values (trim(p_name), encode(extensions.digest(v_token, 'sha256'), 'hex'));
  perform audit('Mendaftarkan tablet', jsonb_build_object('nama', p_name));
  return v_token;
end $$;

create or replace function kiosk_set_active(p_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Hanya HR atau Store Manager'; end if;
  update kiosk_devices set active = p_active where id = p_id;
  perform audit(case when p_active then 'Mengaktifkan tablet' else 'Menonaktifkan tablet' end,
    jsonb_build_object('nama', (select name from kiosk_devices where id = p_id)));
end $$;

create or replace function kiosk_ping(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v kiosk_devices;
begin
  update kiosk_devices set last_seen = now()
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and active returning * into v;
  if v.id is null then raise exception 'TABLET_TIDAK_TERDAFTAR'; end if;
  -- Hemat ruang database: hapus foto scan yang sudah lama (data absennya tetap ada).
  update scan_log set photo = null
   where photo is not null and scanned_at < now() - make_interval(days => setting_int('photo_days', 90));
  return jsonb_build_object('name', v.name, 'server_time', now());
end $$;

-- Scan pertama = absen masuk, scan berikutnya = absen pulang.
-- p_at diisi tablet saat scan offline yang dikirim belakangan.
create or replace function kiosk_scan(p_token text, p_qr text, p_at timestamptz default null, p_photo text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_dev kiosk_devices; v_emp employees; v_at timestamptz; v_att attendance; v_last scan_log;
  v_date date; w record; v_kind text; v_late int := 0; v_early int := 0;
  v_grace int := setting_int('grace_minutes', 5); v_dup int := setting_int('duplicate_minutes', 2);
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

  -- Scan ganda (QR terbaca dua kali dalam beberapa detik/menit) diabaikan.
  select * into v_last from scan_log
   where employee_id = v_emp.id and kind in ('masuk','pulang')
     and scanned_at between v_at - make_interval(mins => v_dup) and v_at + make_interval(mins => v_dup)
   order by scanned_at desc limit 1;
  if v_last.id is not null then
    insert into scan_log(device_id, employee_id, scanned_at, kind, photo) values (v_dev.id, v_emp.id, v_at, 'duplikat', null);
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
      device_id = v_dev.id, updated_at = now() where id = v_att.id;
  else
    v_kind := 'masuk';
    v_date := coalesce(v_att.work_date, (v_at at time zone 'Asia/Jakarta')::date);
    select * into w from shift_window(v_emp.id, v_date);
    if w.t_start is not null and minutes_between(w.t_start, v_at) > v_grace then
      v_late := minutes_between(w.t_start, v_at);
    end if;
    insert into attendance(employee_id, work_date, shift_code, check_in, late_minutes, device_id)
    values (v_emp.id, v_date, w.shift_code, v_at, v_late, v_dev.id)
    on conflict (employee_id, work_date) do update set check_in = excluded.check_in, late_minutes = excluded.late_minutes,
      shift_code = excluded.shift_code, device_id = excluded.device_id, updated_at = now();
  end if;

  insert into scan_log(device_id, employee_id, scanned_at, kind, photo) values (v_dev.id, v_emp.id, v_at, v_kind, p_photo);

  return jsonb_build_object('status', 'ok', 'kind', v_kind, 'name', v_emp.name, 'nik', v_emp.nik,
    'role_label', role_label(v_emp.role), 'time', v_at, 'shift', w.shift_name,
    'shift_start', w.t_start, 'shift_end', w.t_end,
    'late_minutes', case when v_kind = 'masuk' then v_late else 0 end, 'early_minutes', v_early);
end $$;

-- ---------------------------------------------------------------------
-- Pengajuan (tukar jadwal, cuti, sakit, izin, koreksi absen, lembur)
-- ---------------------------------------------------------------------
create or replace function submit_request(p_type req_type, p_from date, p_to date, p_reason text,
  p_new_shift text default null, p_in time default null, p_out time default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare v employees; v_id bigint; v_to date := coalesce(p_to, p_from); v_days int; v_today date := local_today();
begin
  select * into v from employees where user_id = auth.uid() and active;
  if v.id is null then raise exception 'Belum login'; end if;
  if v.supervisor_id is null then raise exception 'Anda belum punya atasan di sistem. Hubungi HR.'; end if;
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

  insert into requests(employee_id, type, date_from, date_to, new_shift, corr_in, corr_out, reason, approver_id)
  values (v.id, p_type, p_from, v_to,
          case when p_type = 'tukar_jadwal' then p_new_shift end,
          case when p_type = 'koreksi_absen' then p_in end,
          case when p_type = 'koreksi_absen' then p_out end,
          trim(p_reason), v.supervisor_id)
  returning id into v_id;
  perform audit('Membuat pengajuan', jsonb_build_object('id', v_id, 'jenis', p_type, 'dari', p_from, 'sampai', v_to));
  return v_id;
end $$;

create or replace function cancel_request(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  update requests set status = 'cancelled', qr_token = null
   where id = p_id and employee_id = my_emp_id() and status = 'pending';
  if not found then raise exception 'Pengajuan tidak bisa dibatalkan'; end if;
  perform audit('Membatalkan pengajuan', jsonb_build_object('id', p_id));
end $$;

-- QR yang ditunjukkan pemohon kepada atasan. Berlaku beberapa menit dan diperbarui otomatis.
create or replace function request_qr(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v requests; v_min int := setting_int('request_qr_minutes', 5);
begin
  update requests set qr_token = 'REQ-' || encode(extensions.gen_random_bytes(12), 'hex'),
                      qr_expires = now() + make_interval(mins => v_min)
   where id = p_id and employee_id = my_emp_id() and status = 'pending'
  returning * into v;
  if v.id is null then raise exception 'Pengajuan tidak ditemukan atau sudah diputuskan'; end if;
  return jsonb_build_object('token', v.qr_token, 'expires', v.qr_expires);
end $$;

-- Siapa yang boleh memutuskan: atasan langsung (yang tercatat saat pengajuan),
-- atau atasan berikutnya bila belum direspons setelah N hari / atasan sudah nonaktif.
create or replace function can_decide(r requests, p_me uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_appr employees;
begin
  if p_me is null or r.status <> 'pending' or p_me = r.employee_id then return false; end if;
  if p_me = r.approver_id then return true; end if;
  select * into v_appr from employees where id = r.approver_id;
  if v_appr.id is null then
    return p_me = (select supervisor_id from employees where id = r.employee_id);
  end if;
  return p_me = v_appr.supervisor_id
     and (not v_appr.active or now() - r.created_at > make_interval(days => setting_int('escalate_days', 2)));
end $$;

create or replace function request_json(r requests) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(r) - 'qr_token' || jsonb_build_object(
    'code', 'PJ-' || lpad(r.id::text, 4, '0'),
    'employee', (select jsonb_build_object('name', e.name, 'nik', e.nik, 'role_label', role_label(e.role), 'department', e.department) from employees e where e.id = r.employee_id),
    'approver', (select jsonb_build_object('name', e.name, 'role_label', role_label(e.role)) from employees e where e.id = r.approver_id),
    'decider',  (select jsonb_build_object('name', e.name, 'role_label', role_label(e.role)) from employees e where e.id = r.decided_by),
    'new_shift_name', (select name from shifts where code = r.new_shift),
    'current_shifts', (select coalesce(jsonb_agg(jsonb_build_object('date', s.work_date, 'code', s.shift_code, 'name', sh.name) order by s.work_date), '[]')
                         from schedules s join shifts sh on sh.code = s.shift_code where s.employee_id = r.employee_id and s.work_date between r.date_from and r.date_to),
    'leave_left', (select e.leave_quota - leave_used(e.id, extract(year from r.date_from)::int) from employees e where e.id = r.employee_id),
    'can_decide', can_decide(r, my_emp_id())
  )
$$;

create or replace function get_request(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r requests;
begin
  select * into r from requests where id = p_id and employee_id in (select visible_emp_ids());
  if r.id is null then raise exception 'Pengajuan tidak ditemukan'; end if;
  return request_json(r);
end $$;

-- Dipanggil setelah atasan memindai QR pengajuan di HP pemohon.
create or replace function request_by_qr(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r requests;
begin
  select * into r from requests where qr_token = trim(p_token);
  if r.id is null then raise exception 'QR pengajuan tidak dikenal'; end if;
  if r.status <> 'pending' then raise exception 'Pengajuan ini sudah diputuskan'; end if;
  if r.qr_expires < now() then raise exception 'QR pengajuan sudah kedaluwarsa. Minta pemohon membuka ulang QR-nya.'; end if;
  if not can_decide(r, my_emp_id()) then
    perform audit('Scan QR pengajuan ditolak: bukan atasan pemohon', jsonb_build_object('id', r.id));
    raise exception 'Anda bukan atasan langsung pemohon, jadi tidak bisa memutuskan pengajuan ini.';
  end if;
  return request_json(r) || jsonb_build_object('scan_token', r.qr_token);
end $$;

create or replace function decide_request(p_id bigint, p_approve boolean, p_note text default null, p_scan_token text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r requests; v_me uuid := my_emp_id(); v_via text; d date; v_code text; w record; v_in timestamptz; v_out timestamptz; v_late int := 0; v_early int := 0;
begin
  select * into r from requests where id = p_id for update;
  if r.id is null then raise exception 'Pengajuan tidak ditemukan'; end if;
  if not can_decide(r, v_me) then raise exception 'Anda tidak berwenang memutuskan pengajuan ini'; end if;
  v_via := case when p_scan_token is not null and p_scan_token = r.qr_token and r.qr_expires > now() - interval '10 minutes' then 'scan' else 'daftar' end;

  update requests set status = case when p_approve then 'approved'::req_status else 'rejected'::req_status end,
    decided_by = v_me, decided_at = now(), decided_via = v_via, note = nullif(trim(p_note), ''), qr_token = null
  where id = r.id;

  if p_approve then
    if r.type in ('tukar_jadwal','cuti','sakit','izin') then
      v_code := case r.type when 'tukar_jadwal' then r.new_shift when 'cuti' then 'C' when 'sakit' then 'SK' else 'I' end;
      for d in select generate_series(r.date_from, r.date_to, interval '1 day')::date loop
        insert into schedules(employee_id, work_date, shift_code, updated_by) values (r.employee_id, d, v_code, v_me)
        on conflict (employee_id, work_date) do update set shift_code = excluded.shift_code, updated_at = now(), updated_by = v_me;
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
  end if;

  perform audit(case when p_approve then 'Menyetujui pengajuan' else 'Menolak pengajuan' end,
    jsonb_build_object('id', r.id, 'kode', 'PJ-' || lpad(r.id::text, 4, '0'), 'jenis', r.type, 'via', v_via,
                       'pemohon', (select name from employees where id = r.employee_id)));
  select * into r from requests where id = r.id;
  return request_json(r);
end $$;

-- Daftar pengajuan yang menunggu keputusan pengguna saat ini.
create or replace function my_approvals() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_me uuid := my_emp_id();
begin
  return coalesce((select jsonb_agg(request_json(r) order by r.created_at)
    from requests r where r.status = 'pending' and r.employee_id in (select subordinate_ids(v_me)) and can_decide(r, v_me)), '[]');
end $$;

create or replace function my_requests(p_limit int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce((select jsonb_agg(request_json(r) order by r.created_at desc)
    from (select * from requests where employee_id = my_emp_id() order by created_at desc limit p_limit) r), '[]');
end $$;

-- ---------------------------------------------------------------------
-- Rekap bulanan
-- ---------------------------------------------------------------------
create or replace function report_month(p_month date)
returns table(employee_id uuid, nik text, name text, role text, department text,
  hari_kerja int, hadir int, telat int, telat_menit int, pulang_cepat int, tidak_absen_pulang int,
  cuti int, sakit int, izin int, alpa int)
language sql stable security definer set search_path = public as $$
  with emp as (
    select e.* from employees e where e.id in (select visible_emp_ids()) and e.active
  ), days as (
    select s.employee_id, s.work_date, s.shift_code, sh.is_work
      from schedules s join shifts sh on sh.code = s.shift_code
     where s.work_date >= p_month and s.work_date < (p_month + interval '1 month')::date
  ), att as (
    select a.* from attendance a
     where a.work_date >= p_month and a.work_date < (p_month + interval '1 month')::date
  )
  select e.id, e.nik, e.name, role_label(e.role), e.department,
    (select count(*) from days d where d.employee_id = e.id and d.is_work)::int,
    (select count(*) from att a where a.employee_id = e.id and a.check_in is not null)::int,
    (select count(*) from att a where a.employee_id = e.id and a.late_minutes > 0)::int,
    (select coalesce(sum(a.late_minutes), 0) from att a where a.employee_id = e.id)::int,
    (select count(*) from att a where a.employee_id = e.id and a.early_minutes > 0)::int,
    (select count(*) from att a where a.employee_id = e.id and a.check_in is not null and a.check_out is null and a.work_date < local_today())::int,
    (select count(*) from days d where d.employee_id = e.id and d.shift_code = 'C')::int,
    (select count(*) from days d where d.employee_id = e.id and d.shift_code = 'SK')::int,
    (select count(*) from days d where d.employee_id = e.id and d.shift_code = 'I')::int,
    (select count(*) from days d where d.employee_id = e.id and d.is_work and d.work_date < local_today()
       and not exists (select 1 from att a where a.employee_id = e.id and a.work_date = d.work_date and a.check_in is not null))::int
  from emp e order by e.name
$$;

-- ---------------------------------------------------------------------
-- Hak menjalankan fungsi
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function check_activation(text, text) to anon, authenticated;
grant execute on function kiosk_scan(text, text, timestamptz, text) to anon, authenticated;
grant execute on function kiosk_ping(text) to anon, authenticated;
grant execute on function local_today(), at_local(date, time) to anon, authenticated;

grant execute on function
  my_emp_id(), my_role(), is_admin(), visible_emp_ids(), ancestor_ids(uuid), subordinate_ids(uuid),
  local_today(), local_now(), role_level(role_t), role_label(role_t), leave_used(uuid, int),
  claim_account(text, text), my_profile(),
  hr_save_employee(jsonb), hr_issue_activation(uuid), hr_regenerate_qr(uuid), hr_employee_secrets(uuid[]),
  hr_set_schedules(jsonb), hr_copy_pattern(date), hr_publish_month(date),
  kiosk_register(text), kiosk_set_active(uuid, boolean),
  submit_request(req_type, date, date, text, text, time, time), cancel_request(bigint), request_qr(bigint),
  get_request(bigint), request_by_qr(text), decide_request(bigint, boolean, text, text),
  my_approvals(), my_requests(int), report_month(date)
to authenticated;
