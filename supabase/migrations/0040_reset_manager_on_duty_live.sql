-- =====================================================================
-- NAIK LIVE reset kata sandi oleh Manager on duty / HR (jalankan hanya setelah Erik bilang "live").
--  - Aturan lama (atasan langsung/TL) diganti: pw_reset_can_ = pw_reset_duty_.
--  - Notifikasi reset hanya ke Manager on duty (atau semua Manager bila tidak ada yang on duty),
--    HR, dan Store Manager. Team Leader tidak lagi.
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
