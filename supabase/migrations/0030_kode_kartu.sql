-- Kartu yang isinya bukan NIK di data karyawan (mis. "S1xxxx-…", nomor KTP): simpan sebagai "kode kartu"
-- pada karyawan yang sudah ada, sehingga tablet mengenalinya tanpa membuat data karyawan ganda.

alter table employees add column if not exists card_code text;
create unique index if not exists employees_card_code_uq on employees(upper(card_code)) where card_code is not null;

create or replace function emp_by_qr(p_qr text) returns setof employees
language sql stable security definer set search_path = public as $$
  select * from employees
   where qr_token = trim(coalesce(p_qr, ''))
      or upper(nik) = upper(trim(coalesce(p_qr, '')))
      or (card_code is not null and upper(card_code) = upper(trim(coalesce(p_qr, ''))))
      or (trim(coalesce(p_qr, '')) ~ '^[0-9]+$' and nik ~ '^[0-9]+$'
          and ltrim(trim(p_qr), '0') <> '' and ltrim(nik, '0') = ltrim(trim(p_qr), '0'))
   order by (qr_token = trim(coalesce(p_qr, ''))) desc, (upper(nik) = upper(trim(coalesce(p_qr, '')))) desc,
            (upper(coalesce(card_code, '')) = upper(trim(coalesce(p_qr, '')))) desc, active desc
   limit 1
$$;
revoke execute on function emp_by_qr(text) from public, anon, authenticated;

-- Inti: hubungkan kode kartu ke karyawan + catat scan pertama hari ini sebagai absen masuk.
create or replace function card_link_(p_code text, p_emp uuid, p_by uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare e employees; o employees; s record; v_code text := trim(coalesce(p_code, ''));
begin
  if v_code !~ '^[A-Za-z0-9._-]{3,40}$' then raise exception 'Kode kartu tidak valid. Kartu perlu dicetak ulang.'; end if;
  select * into e from employees where id = p_emp and active and not lp_pintu for update;
  if e.id is null then raise exception 'Karyawan tidak ditemukan / nonaktif'; end if;
  select * into o from emp_by_qr(v_code);
  if o.id is not null and o.id <> e.id then raise exception 'Kode kartu ini sudah dipakai %', o.name; end if;
  update employees set card_code = v_code where id = e.id;
  select * into s from scan_log where kind = 'tidak_dikenal' and upper(raw) = upper(v_code)
     and (scanned_at at time zone 'Asia/Jakarta')::date = local_today() order by scanned_at limit 1;
  if s.id is not null and not exists (select 1 from attendance where employee_id = e.id and work_date = local_today() and check_in is not null) then
    begin
      perform attendance_punch(e.id, s.scanned_at, null, s.photo, s.by_emp);
      update scan_log set note = coalesce(note || ' · ', '') || 'Kartu dihubungkan: ' || e.name where id = s.id;
    exception when others then null;
    end;
  end if;
  if e.user_id is null and (e.activation_code is null or e.activation_expires < now()) then
    perform issue_code_(e.id, interval '14 days');
  end if;
  perform audit('Kode kartu dihubungkan', jsonb_build_object('karyawan', e.name, 'nik', e.nik, 'kode_kartu', v_code, 'kode_lama', e.card_code));
  return e.id;
end $$;
revoke execute on function card_link_(text, uuid, uuid) from public, anon, authenticated;

-- HR / SM: kartu tidak dikenal (7 hari) + hubungkan langsung tanpa menunggu pendaftaran.
create or replace function unknown_cards(p_days int default 7) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if my_role() not in ('hr','store_manager') then raise exception 'Hanya HR atau Store Manager'; end if;
  return coalesce((select jsonb_agg(x order by x->>'last' desc) from (
    select jsonb_build_object('code', raw, 'n', count(*), 'first', min(scanned_at), 'last', max(scanned_at),
      'photo', (select photo from scan_log p where p.kind = 'tidak_dikenal' and p.raw = l.raw and p.photo is not null order by scanned_at desc limit 1),
      'valid', raw ~ '^[A-Za-z0-9._-]{3,40}$',
      'reg', (select jsonb_build_object('id', r.id, 'name', r.name, 'status', r.status) from emp_registrations r where upper(r.nik) = upper(l.raw) order by r.created_at desc limit 1)) x
      from scan_log l
     where l.kind = 'tidak_dikenal' and l.scanned_at > now() - make_interval(days => greatest(1, least(p_days, 30)))
       and not exists (select 1 from emp_by_qr(l.raw))
     group by l.raw) q), '[]');
end $$;
revoke execute on function unknown_cards(int) from public, anon;
grant execute on function unknown_cards(int) to authenticated;

create or replace function card_link(p_code text, p_emp uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid; e employees; r emp_registrations;
begin
  if my_role() not in ('hr','store_manager') then raise exception 'Hanya HR atau Store Manager'; end if;
  v := card_link_(p_code, p_emp, my_emp_id());
  for r in select * from emp_registrations where upper(nik) = upper(trim(p_code)) and status = 'pending' loop
    update emp_registrations set status = 'approved', decided_by = my_emp_id(), decided_at = now(), employee_id = v,
      reason = 'Dihubungkan ke karyawan yang sudah ada' where id = r.id;
  end loop;
  select * into e from employees where id = v;
  return jsonb_build_object('ok', true, 'name', e.name);
end $$;
revoke execute on function card_link(text, uuid) from public, anon;
grant execute on function card_link(text, uuid) to authenticated;

create or replace function card_unlink(p_emp uuid) returns void
language plpgsql security definer set search_path = public as $$
declare e employees;
begin
  if my_role() not in ('hr','store_manager') then raise exception 'Hanya HR atau Store Manager'; end if;
  select * into e from employees where id = p_emp;
  update employees set card_code = null where id = p_emp;
  perform audit('Kode kartu dilepas', jsonb_build_object('karyawan', e.name, 'kode_kartu', e.card_code));
end $$;
revoke execute on function card_unlink(uuid) from public, anon;
grant execute on function card_unlink(uuid) to authenticated;

create or replace function reg_row_(r emp_registrations, p_photo boolean default false) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(r) - 'token' || jsonb_build_object(
    'role_label', role_label(r.role),
    'supervisor', (select name from employees where id = r.supervisor_id),
    'decided_by_name', (select name || ' (' || role_label(role) || ')' from employees where id = r.decided_by),
    'scans', (select count(*) from scan_log where kind = 'tidak_dikenal' and upper(raw) = upper(r.nik) and scanned_at > r.created_at - interval '7 days'),
    'first_scan', (select min(scanned_at) from scan_log where kind = 'tidak_dikenal' and upper(raw) = upper(r.nik) and scanned_at > r.created_at - interval '7 days'),
    'similar', case when p_photo then (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'nik', e.nik, 'department', e.department,
                     'zone', e.zone, 'card_code', e.card_code) order by (e.department = r.department) desc, e.name), '[]')
               from (select * from employees e where e.active and not e.lp_pintu and coalesce(e.department, '') <> 'TEST'
                       and (lower(e.name) like '%' || lower(split_part(r.name, ' ', 1)) || '%'
                            or lower(r.name) like '%' || lower(split_part(e.name, ' ', 1)) || '%')
                     limit 8) e) end,
    'photo', case when p_photo then (select photo from scan_log where kind = 'tidak_dikenal' and upper(raw) = upper(r.nik) and photo is not null
                                       and scanned_at > r.created_at - interval '7 days' order by scanned_at desc limit 1) end)
$$;
revoke execute on function reg_row_(emp_registrations, boolean) from public, anon, authenticated;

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

  if p_ok and nullif(p_fix->>'link_emp', '') is not null then
    -- kartu milik karyawan yang sudah ada: simpan kode kartu, tidak membuat data baru
    if v_me.role not in ('hr','store_manager') and not sees_(v_me.id, (p_fix->>'link_emp')::uuid) then
      raise exception 'Karyawan itu bukan anggota tim Anda. Minta HR / Store Manager menghubungkan kartunya.'; end if;
    v_emp := card_link_(r.nik, (p_fix->>'link_emp')::uuid, v_me.id);
    update emp_registrations set status = 'approved', decided_by = v_me.id, decided_at = now(), employee_id = v_emp,
      reason = 'Dihubungkan ke karyawan yang sudah ada' where id = r.id;
    perform audit('Pendaftaran dihubungkan ke karyawan lama', jsonb_build_object('kode', r.nik, 'pendaftar', r.name));
  elsif p_ok then
    -- koreksi pemverifikasi (NIK tidak bisa diubah)
    n := reg_norm_(jsonb_build_object('nik', r.nik, 'name', r.name, 'department', r.department, 'role', r.role, 'zone', r.zone,
                                      'brand', r.brand, 'supervisor_id', r.supervisor_id) || coalesce(p_fix - 'nik', '{}'));
    if exists (select 1 from emp_by_qr(r.nik)) then
      raise exception 'NIK % sudah ada di data karyawan', r.nik; end if;
    insert into employees(nik, name, role, department, zone, brand, category, supervisor_id)
    values (r.nik, n.name, n.role, n.department, n.zone, n.brand, n.category, n.supervisor_id) returning id into v_emp;
    perform issue_code_(v_emp, interval '14 days');
    -- scan pertama hari ini (QR belum dikenal) dicatat sebagai absen masuk
    select * into s from scan_log where kind = 'tidak_dikenal' and (upper(raw) = upper(r.nik) or (raw ~ '^[0-9]+$' and r.nik ~ '^[0-9]+$' and ltrim(raw, '0') = ltrim(r.nik, '0')))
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

-- Snapshot tablet: hash kode kartu agar dikenali instan (juga saat offline).
do $$
declare d text;
begin
  d := pg_get_functiondef('lp_snapshot()'::regprocedure);
  if position('''hc''' in d) = 0 then
    if position('''hn'', encode(extensions.digest(e.nik, ''sha256''), ''hex''),' in d) = 0 then raise exception 'Pola lp_snapshot tidak ditemukan'; end if;
    execute replace(d, '''hn'', encode(extensions.digest(e.nik, ''sha256''), ''hex''),',
      '''hn'', encode(extensions.digest(e.nik, ''sha256''), ''hex''), ''hc'', case when e.card_code is not null then encode(extensions.digest(e.card_code, ''sha256''), ''hex'') end,');
  end if;
end $$;
