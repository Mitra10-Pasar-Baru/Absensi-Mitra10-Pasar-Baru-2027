-- =====================================================================
-- Persetujuan tanpa scan ID card (jarak jauh), permintaan Erik 16 Des 2026:
--  - HR: hanya bila jadwal hari ini BTG (Tugas Bitung), L (Libur), atau C (Cuti).
--  - Store Manager: hanya bila jadwal hari ini L atau C (tidak berubah).
--  Berlaku untuk semua pengajuan (lewat jarak_jauh_ok_) dan reset kata sandi.
-- Aman dijalankan ulang.
-- =====================================================================

create or replace function jarak_jauh_ok_(p_emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from employees e join schedules s on s.employee_id = e.id and s.work_date = local_today()
    where e.id = p_emp and e.active
      and ((e.role = 'hr' and s.shift_code in ('BTG', 'L', 'C'))
        or (e.role = 'store_manager' and s.shift_code in ('L', 'C'))))
$$;
revoke execute on function jarak_jauh_ok_(uuid) from public, anon, authenticated;

-- Reset kata sandi tanpa scan: HR atau Store Manager yang memenuhi jarak_jauh_ok_.
do $$
declare d text; a text := $a$if v_me.role <> 'store_manager' or not jarak_jauh_ok_(v_me.id) then
      raise exception 'Wajib scan ID card karyawan. Tanpa scan hanya untuk Store Manager saat jadwal Libur/Cuti.'; end if;$a$;
  b text := $b$if v_me.role not in ('hr', 'store_manager') or not jarak_jauh_ok_(v_me.id) then
      raise exception 'Wajib scan ID card karyawan. Tanpa scan hanya untuk HR (jadwal BTG/Libur/Cuti) dan Store Manager (Libur/Cuti).'; end if;$b$;
begin
  select pg_get_functiondef('pw_reset_resolve_v2(bigint,text)'::regprocedure) into d;
  if position(b in d) > 0 then return; end if;
  if position(a in d) = 0 then raise exception 'Pola tidak ditemukan di pw_reset_resolve_v2'; end if;
  execute replace(d, a, b);
end $$;
