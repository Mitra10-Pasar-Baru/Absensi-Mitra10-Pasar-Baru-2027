-- =====================================================================
-- Halaman tanpa login lebih tertutup (permintaan Erik, 14 Des 2026)
--  - Pilihan form daftar (daftar nama atasan, brand) hanya dibuka setelah
--    NIK diperiksa dan belum ada di sistem: reg_options_for(p_nik).
--    reg_options() tanpa NIK tidak lagi bisa dipanggil tanpa login.
--  - Lupa kata sandi tidak lagi menampilkan nama atasan.
--  - Kode tablet kiosk lama yang tidak pernah dipakai dinonaktifkan.
--  - Hak TRUNCATE/TRIGGER/REFERENCES yang tidak perlu dicabut dari anon.
-- Login LP-PK tidak diubah. Aman dijalankan ulang.
-- =====================================================================

create or replace function reg_options_for(p_nik text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(reg_check(p_nik)->>'state', '') <> 'baru' then
    raise exception 'Periksa NIK dulu. Form daftar hanya untuk NIK yang belum terdaftar.';
  end if;
  return reg_options();
end $$;
grant execute on function reg_options_for(text) to anon, authenticated;
revoke execute on function reg_options() from public, anon;
grant execute on function reg_options() to authenticated;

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
  return jsonb_build_object('ok', true, 'ada_atasan', e.supervisor_id is not null);
end $$;
grant execute on function request_password_reset(text) to anon, authenticated;

update kiosk_devices set active = false where active and last_seen is null;

revoke truncate, trigger, references on door_exits, promo_files, schedule_live from anon;
