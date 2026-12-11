-- Kode aktivasi massal + slip, dan "Lupa kata sandi" lewat atasan langsung (scan ID card karyawan).

-- Inti pembuatan kode (dipakai HR satuan, massal, dan reset lewat atasan).
create or replace function issue_code_(p_emp uuid, p_valid interval) returns text
language plpgsql security definer set search_path = public as $$
declare v employees; v_code text := random_code(8);
begin
  select * into v from employees where id = p_emp for update;
  if not found then raise exception 'Karyawan tidak ditemukan'; end if;
  if v.user_id is not null then
    if v.user_id = auth.uid() then raise exception 'Tidak bisa mereset akun sendiri saat sedang login'; end if;
    delete from auth.users where id = v.user_id;
  end if;
  delete from auth.users u
   where split_part(lower(u.email), '@', 1) = lower(trim(v.nik))
     and not exists (select 1 from employees e where e.user_id = u.id);
  update employees set user_id = null, activation_code = v_code, activation_expires = now() + p_valid where id = p_emp;
  return v_code;
end $$;
revoke execute on function issue_code_(uuid, interval) from public, anon, authenticated;

-- Massal: hanya karyawan aktif yang BELUM punya akun (akun yang sudah jalan tidak diputus).
create or replace function hr_issue_activation_bulk(p_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e employees; n int := 0; skip int := 0;
begin
  if not is_admin() then raise exception 'Hanya HR, Manager, atau Store Manager'; end if;
  for e in select * from employees where id = any(p_ids) loop
    if e.user_id is not null or not e.active or e.lp_pintu or (e.role = 'store_manager' and my_role() <> 'store_manager') then
      skip := skip + 1; continue;
    end if;
    perform issue_code_(e.id, interval '7 days');
    n := n + 1;
  end loop;
  perform audit('Membuat kode aktivasi massal', jsonb_build_object('jumlah', n, 'dilewati', skip));
  return jsonb_build_object('dibuat', n, 'dilewati', skip);
end $$;
grant execute on function hr_issue_activation_bulk(uuid[]) to authenticated;

-- Data slip (cetak / cetak ulang) untuk kode yang masih berlaku.
create or replace function hr_activation_slips(p_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Hanya HR, Manager, atau Store Manager'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'nik', e.nik, 'name', e.name, 'bagian', bagian(e.department, e.zone),
      'role_label', role_label(e.role), 'code', e.activation_code, 'expires', e.activation_expires)
      order by bagian(e.department, e.zone), e.name)
    from employees e where e.id = any(p_ids) and e.user_id is null and e.activation_code is not null and e.activation_expires > now()), '[]');
end $$;
grant execute on function hr_activation_slips(uuid[]) to authenticated;

-- Permintaan lupa kata sandi
create table if not exists pw_reset_requests (
  id bigint generated always as identity primary key,
  employee_id uuid not null references employees(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  status text not null default 'menunggu' check (status in ('menunggu','selesai','ditolak','kedaluwarsa')),
  handled_by uuid references employees(id), handled_at timestamptz
);
create index if not exists pw_reset_emp_idx on pw_reset_requests(employee_id, created_at desc);
alter table pw_reset_requests enable row level security;
revoke all on pw_reset_requests from anon, authenticated;

create or replace function short_name_(p text) returns text language sql immutable as $$
  select case when position(' ' in trim(p)) = 0 then initcap(trim(p))
              else initcap(split_part(trim(p), ' ', 1)) || ' ' || upper(left(split_part(trim(p), ' ', 2), 1)) || '.' end
$$;

-- Dipanggil dari halaman login (tanpa login).
create or replace function request_password_reset(p_nik text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e employees; s employees; v_recent int;
begin
  select * into e from employees where upper(nik) = upper(trim(coalesce(p_nik, ''))) and active and not lp_pintu;
  if e.id is null then raise exception 'NIK/Salper tidak terdaftar. Periksa kembali atau hubungi HR.'; end if;
  select count(*) into v_recent from pw_reset_requests where employee_id = e.id and created_at > now() - interval '1 hour';
  if v_recent >= 3 then raise exception 'Terlalu banyak permintaan. Coba lagi 1 jam lagi atau temui HR.'; end if;
  update pw_reset_requests set status = 'kedaluwarsa' where employee_id = e.id and status = 'menunggu';
  insert into pw_reset_requests(employee_id) values (e.id);
  select * into s from employees where id = e.supervisor_id and active;
  return jsonb_build_object('atasan', case when s.id is null then null else short_name_(s.name) end,
    'atasan_peran', case when s.id is null then null else role_label(s.role) end);
end $$;
grant execute on function request_password_reset(text) to anon, authenticated;

create or replace function pw_reset_can_(r pw_reset_requests, p_me employees) returns boolean
language sql stable security definer set search_path = public as $$
  select p_me.role in ('hr','store_manager')
      or exists (select 1 from employees e where e.id = r.employee_id and e.supervisor_id = p_me.id)
$$;
revoke execute on function pw_reset_can_(pw_reset_requests, employees) from public, anon, authenticated;

create or replace function pw_reset_pending() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_me employees;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  if v_me.id is null then return '[]'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'created_at', r.created_at, 'expires_at', r.expires_at,
      'name', e.name, 'nik', e.nik, 'bagian', bagian(e.department, e.zone), 'role_label', role_label(e.role)) order by r.created_at)
    from pw_reset_requests r join employees e on e.id = r.employee_id
    where r.status = 'menunggu' and r.expires_at > now() and e.id <> v_me.id and pw_reset_can_(r, v_me)), '[]');
end $$;
grant execute on function pw_reset_pending() to authenticated;

create or replace function pw_reset_resolve(p_id bigint, p_card text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me employees; r pw_reset_requests; e employees; o employees; v_code text;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  select * into r from pw_reset_requests where id = p_id for update;
  if r.id is null or v_me.id is null or not pw_reset_can_(r, v_me) then raise exception 'Permintaan tidak ditemukan'; end if;
  if r.status <> 'menunggu' or r.expires_at <= now() then raise exception 'Permintaan ini sudah diproses atau kedaluwarsa'; end if;
  select * into e from employees where id = r.employee_id;
  if e.id = v_me.id then raise exception 'Tidak bisa memproses permintaan untuk diri sendiri'; end if;
  if e.role = 'store_manager' and v_me.role <> 'store_manager' then raise exception 'Hanya Store Manager'; end if;
  select * into o from emp_by_qr(p_card);
  if o.id is distinct from e.id then
    perform audit('Scan ID card reset kata sandi gagal', jsonb_build_object('untuk', e.name, 'qr_milik', coalesce(o.name, 'tidak dikenal')));
    return jsonb_build_object('ok', false, 'owner', o.name, 'name', e.name);
  end if;
  v_code := issue_code_(e.id, interval '24 hours');
  update pw_reset_requests set status = 'selesai', handled_by = v_me.id, handled_at = now() where id = p_id;
  perform audit('Mereset kata sandi (scan ID card)', jsonb_build_object('nik', e.nik, 'nama', e.name));
  return jsonb_build_object('ok', true, 'code', v_code, 'nik', e.nik, 'name', e.name, 'expires', now() + interval '24 hours');
end $$;
grant execute on function pw_reset_resolve(bigint, text) to authenticated;

create or replace function pw_reset_reject(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_me employees; r pw_reset_requests;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  select * into r from pw_reset_requests where id = p_id for update;
  if r.id is null or v_me.id is null or not pw_reset_can_(r, v_me) then raise exception 'Permintaan tidak ditemukan'; end if;
  if r.status <> 'menunggu' then raise exception 'Permintaan ini sudah diproses'; end if;
  update pw_reset_requests set status = 'ditolak', handled_by = v_me.id, handled_at = now() where id = p_id;
  perform audit('Menolak permintaan reset kata sandi', jsonb_build_object('nama', (select name from employees where id = r.employee_id)));
end $$;
grant execute on function pw_reset_reject(bigint) to authenticated;
