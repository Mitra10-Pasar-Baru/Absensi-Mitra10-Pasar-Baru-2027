-- =====================================================================
-- NAIK LIVE reset kata sandi oleh Manager on duty / HR (jalankan hanya setelah Erik bilang "live").
--  - Aturan lama (atasan langsung/TL) diganti: pw_reset_can_ = pw_reset_duty_.
--  - Notifikasi reset hanya ke Manager on duty (atau semua Manager bila tidak ada yang on duty),
--    HR, dan Store Manager. Team Leader tidak lagi.
--  - Persetujuan tanpa scan oleh Store Manager untuk SEMUA pengajuan hanya saat jadwal SM
--    hari ini L/C (jarak_jauh_ok_). HR tetap boleh tanpa scan seperti sebelumnya.
-- Aman dijalankan ulang.
-- =====================================================================

create or replace function pw_reset_can_(r pw_reset_requests, p_me employees) returns boolean
language sql stable security definer set search_path = public as $$
  select pw_reset_duty_(p_me)
$$;
revoke execute on function pw_reset_can_(pw_reset_requests, employees) from public, anon, authenticated;

create or replace function push_on_pw_reset() returns trigger
language plpgsql security definer set search_path = public as $$
declare e employees; t employees;
begin
  begin
    select * into e from employees where id = new.employee_id;
    for t in select * from employees x where x.active and not x.lp_pintu and x.id <> e.id and pw_reset_duty_(x)
               and (e.role <> 'store_manager' or x.role = 'store_manager') loop
      perform push_enqueue(t.id, 'reset', '🔑 Permintaan reset kata sandi', e.name || ' · ' || coalesce(bagian(e.department, e.zone), '') || '. Perlu scan ID card karyawan.', '#/reset/' || new.id);
    end loop;
  exception when others then null;
  end;
  return null;
end $$;
revoke execute on function push_on_pw_reset() from public, anon, authenticated;

-- Ganti cek "hr/store_manager boleh tanpa scan" dengan jarak_jauh_ok_() pada fungsi yang sedang live.
do $$
declare f record; d text; n text;
begin
  for f in select * from (values
      ('decide_request', $a$v_role not in ('hr','store_manager')$a$, $b$not jarak_jauh_ok_(v_me)$b$),
      ('pulang_decide', $a$if v_me.role not in ('hr','store_manager') then$a$, $b$if not jarak_jauh_ok_(v_me.id) then$b$),
      ('reg_decide', $a$  if v_me.role not in ('hr','store_manager') then
    if p_card is null$a$, $b$  if not jarak_jauh_ok_(v_me.id) then
    if p_card is null$b$),
      ('tl_note_set', $a$v_free := v_me.role in ('hr','store_manager');$a$, $b$v_free := jarak_jauh_ok_(v_me.id);$b$)) t(fn, a, b)
  loop
    select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = f.fn;
    if position(f.b in d) > 0 then continue; end if;  -- sudah diganti
    if position(f.a in d) = 0 then raise exception 'Pola tidak ditemukan di %', f.fn; end if;
    n := replace(d, f.a, f.b);
    execute n;
  end loop;
end $$;
