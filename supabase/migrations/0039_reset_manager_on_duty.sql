-- =====================================================================
-- Reset kata sandi cukup oleh Manager on duty atau HR (permintaan Erik, 15 Des 2026)
--  Tahap UJI: tidak mengubah perilaku aplikasi live.
--  - Fungsi baru *_v2 dipakai build uji: yang boleh memproses = HR, Store Manager,
--    dan Manager yang sedang on duty (scan masuk, belum pulang). Bila tidak ada
--    Manager on duty, semua Manager boleh. Team Leader/atasan langsung tidak lagi.
--    Store Manager boleh menyetujui tanpa scan ID card (p_card kosong) hanya saat jadwalnya L/C.
--  - jarak_jauh_ok_ / my_jarak_jauh(): aturan "tanpa scan" baru (HR, atau SM saat L/C).
--  - request_password_reset() menambah daftar Manager & HR yang sedang bertugas
--    (field baru, aplikasi live mengabaikannya).
--  Saat naik live: 0040 mengganti pw_reset_can_ & notifikasi ke aturan yang sama.
-- Aman dijalankan ulang.
-- =====================================================================

-- Boleh menyetujui jarak jauh (tanpa scan ID card)?  HR: ya (seperti sekarang).
-- Store Manager: hanya bila jadwalnya hari ini L (Libur) atau C (Cuti). Permintaan Erik 15 Des 2026.
create or replace function jarak_jauh_ok_(p_emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from employees e where e.id = p_emp and e.active and (e.role = 'hr'
    or (e.role = 'store_manager' and exists (select 1 from schedules s where s.employee_id = e.id
          and s.work_date = local_today() and s.shift_code in ('L', 'C')))))
$$;
revoke execute on function jarak_jauh_ok_(uuid) from public, anon, authenticated;

-- Untuk tampilan: apakah saya boleh menyetujui tanpa scan hari ini.
create or replace function my_jarak_jauh() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(jarak_jauh_ok_((select id from employees where user_id = auth.uid() and active limit 1)), false)
$$;
revoke execute on function my_jarak_jauh() from public, anon;
grant execute on function my_jarak_jauh() to authenticated;

create or replace function pw_reset_duty_(p_me employees) returns boolean
language sql stable security definer set search_path = public as $$
  select p_me.active and (p_me.role in ('hr', 'store_manager')
      or (p_me.role = 'manager' and (on_duty_(p_me.id)
          or not exists (select 1 from employees m where m.role = 'manager' and m.active and not m.lp_pintu and on_duty_(m.id)))))
$$;
revoke execute on function pw_reset_duty_(employees) from public, anon, authenticated;

create or replace function pw_reset_pending_v2() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_me employees;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  if v_me.id is null or not pw_reset_duty_(v_me) then return '[]'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'created_at', r.created_at, 'expires_at', r.expires_at,
      'name', e.name, 'nik', e.nik, 'bagian', bagian(e.department, e.zone), 'role_label', role_label(e.role)) order by r.created_at)
    from pw_reset_requests r join employees e on e.id = r.employee_id
    where r.status = 'menunggu' and r.expires_at > now() and e.id <> v_me.id
      and (e.role <> 'store_manager' or v_me.role = 'store_manager')), '[]');
end $$;

create or replace function pw_reset_resolve_v2(p_id bigint, p_card text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me employees; r pw_reset_requests; e employees; o employees; v_code text;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  select * into r from pw_reset_requests where id = p_id for update;
  if r.id is null or v_me.id is null or not pw_reset_duty_(v_me) then raise exception 'Permintaan tidak ditemukan'; end if;
  if r.status <> 'menunggu' or r.expires_at <= now() then raise exception 'Permintaan ini sudah diproses atau kedaluwarsa'; end if;
  select * into e from employees where id = r.employee_id;
  if e.id = v_me.id then raise exception 'Tidak bisa memproses permintaan untuk diri sendiri'; end if;
  if e.role = 'store_manager' and v_me.role <> 'store_manager' then raise exception 'Hanya Store Manager'; end if;
  if nullif(trim(coalesce(p_card, '')), '') is null then
    -- Tanpa scan ID card: khusus Store Manager yang hari ini Libur/Cuti.
    if v_me.role <> 'store_manager' or not jarak_jauh_ok_(v_me.id) then
      raise exception 'Wajib scan ID card karyawan. Tanpa scan hanya untuk Store Manager saat jadwal Libur/Cuti.'; end if;
    v_code := issue_code_(e.id, interval '24 hours');
    update pw_reset_requests set status = 'selesai', handled_by = v_me.id, handled_at = now() where id = p_id;
    perform audit('Mereset kata sandi (disetujui jarak jauh, tanpa scan)', jsonb_build_object('nik', e.nik, 'nama', e.name, 'oleh_peran', role_label(v_me.role)));
    return jsonb_build_object('ok', true, 'remote', true, 'code', v_code, 'nik', e.nik, 'name', e.name, 'expires', now() + interval '24 hours');
  end if;
  select * into o from emp_by_qr(p_card);
  if o.id is distinct from e.id then
    perform audit('Scan ID card reset kata sandi gagal', jsonb_build_object('untuk', e.name, 'qr_milik', coalesce(o.name, 'tidak dikenal')));
    return jsonb_build_object('ok', false, 'owner', o.name, 'name', e.name);
  end if;
  v_code := issue_code_(e.id, interval '24 hours');
  update pw_reset_requests set status = 'selesai', handled_by = v_me.id, handled_at = now() where id = p_id;
  perform audit('Mereset kata sandi (scan ID card)', jsonb_build_object('nik', e.nik, 'nama', e.name, 'oleh_peran', role_label(v_me.role)));
  return jsonb_build_object('ok', true, 'code', v_code, 'nik', e.nik, 'name', e.name, 'expires', now() + interval '24 hours');
end $$;

create or replace function pw_reset_reject_v2(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_me employees; r pw_reset_requests;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  select * into r from pw_reset_requests where id = p_id for update;
  if r.id is null or v_me.id is null or not pw_reset_duty_(v_me) then raise exception 'Permintaan tidak ditemukan'; end if;
  if r.status <> 'menunggu' then raise exception 'Permintaan ini sudah diproses'; end if;
  update pw_reset_requests set status = 'ditolak', handled_by = v_me.id, handled_at = now() where id = p_id;
  perform audit('Menolak permintaan reset kata sandi', jsonb_build_object('nama', (select name from employees where id = r.employee_id)));
end $$;

do $$
declare f text;
begin
  foreach f in array array['pw_reset_pending_v2()', 'pw_reset_resolve_v2(bigint, text)', 'pw_reset_reject_v2(bigint)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Siapa yang sedang bertugas (untuk instruksi di HP staff setelah NIK dikenali).
create or replace function pw_reset_bertugas_() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'manager', coalesce((select jsonb_agg(initcap(m.name) order by m.name) from employees m
                          where m.role = 'manager' and m.active and not m.lp_pintu and on_duty_(m.id)), '[]'),
    'hr', coalesce((select jsonb_agg(initcap(h.name) order by h.name) from employees h
                     where h.role = 'hr' and h.active and not h.lp_pintu and on_duty_(h.id)), '[]'))
$$;
revoke execute on function pw_reset_bertugas_() from public, anon, authenticated;

create or replace function request_password_reset(p_nik text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e employees; v_recent int;
begin
  select * into e from employees where upper(nik) = upper(trim(coalesce(p_nik, ''))) and active and not lp_pintu;
  if e.id is null then raise exception 'NIK/Salper tidak ditemukan. Periksa kembali, atau daftar sebagai karyawan baru.'; end if;
  select count(*) into v_recent from pw_reset_requests where employee_id = e.id and created_at > now() - interval '1 hour';
  if v_recent >= 3 then raise exception 'Terlalu banyak permintaan. Coba lagi 1 jam lagi atau temui HR.'; end if;
  update pw_reset_requests set status = 'kedaluwarsa' where employee_id = e.id and status = 'menunggu';
  insert into pw_reset_requests(employee_id) values (e.id);
  return jsonb_build_object('ok', true, 'ada_atasan', e.supervisor_id is not null, 'bertugas', pw_reset_bertugas_());
end $$;
grant execute on function request_password_reset(text) to anon, authenticated;
