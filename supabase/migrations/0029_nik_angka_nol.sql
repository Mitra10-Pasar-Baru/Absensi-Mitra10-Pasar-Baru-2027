-- ID card berisi NIK dengan angka 0 di depan (mis. 012345), sedangkan data karyawan tersimpan tanpa 0 (12345)
-- karena angka 0 hilang saat impor Excel. QR & NIK berupa angka kini dicocokkan tanpa memperhatikan angka 0 di depan.

create or replace function emp_by_qr(p_qr text) returns setof employees
language sql stable security definer set search_path = public as $$
  select * from employees
   where qr_token = trim(coalesce(p_qr, ''))
      or upper(nik) = upper(trim(coalesce(p_qr, '')))
      or (trim(coalesce(p_qr, '')) ~ '^[0-9]+$' and nik ~ '^[0-9]+$'
          and ltrim(trim(p_qr), '0') <> '' and ltrim(nik, '0') = ltrim(trim(p_qr), '0'))
   order by (qr_token = trim(coalesce(p_qr, ''))) desc, (upper(nik) = upper(trim(coalesce(p_qr, '')))) desc, active desc
   limit 1
$$;
revoke execute on function emp_by_qr(text) from public, anon, authenticated;

create or replace function reg_check(p_nik text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v text := upper(trim(coalesce(p_nik, ''))); st text := 'baru';
begin
  if v !~ '^[A-Z0-9._-]{3,30}$' then return jsonb_build_object('state', 'tidak_valid'); end if;
  if exists (select 1 from emp_by_qr(v)) then st := 'terdaftar';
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
  if exists (select 1 from emp_by_qr(r.nik)) then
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

-- Catat ulang: scan pagi ini yang tadinya "tidak dikenal" padahal NIK-nya ada (beda angka 0) → absen masuk.
do $$
declare s record; n int := 0;
begin
  for s in
    select distinct on (e.id) e.id emp, l.id, l.scanned_at, l.photo, l.by_emp, e.name
      from scan_log l
      join employees e on e.active and not e.lp_pintu and e.nik ~ '^[0-9]+$' and l.raw ~ '^[0-9]+$'
                      and ltrim(e.nik, '0') = ltrim(l.raw, '0') and ltrim(l.raw, '0') <> ''
     where l.kind = 'tidak_dikenal' and (l.scanned_at at time zone 'Asia/Jakarta')::date = local_today()
       and not exists (select 1 from attendance a where a.employee_id = e.id and a.work_date = local_today() and a.check_in is not null)
     order by e.id, l.scanned_at
  loop
    begin
      perform attendance_punch(s.emp, s.scanned_at, null, s.photo, s.by_emp);
      update scan_log set note = coalesce(note || ' · ', '') || 'Dicatat ulang (NIK angka 0): ' || s.name where id = s.id;
      n := n + 1;
    exception when others then raise notice 'Gagal catat ulang %: %', s.name, sqlerrm;
    end;
  end loop;
  raise notice 'Dicatat ulang: % karyawan', n;
end $$;
