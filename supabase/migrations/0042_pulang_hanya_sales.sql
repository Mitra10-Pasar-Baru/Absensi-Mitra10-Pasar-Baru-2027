-- Izin jam pulang hanya untuk staff Sales (permintaan erik 16 Des 2026). Bagian lain pulang tanpa approval:
-- tidak ada kartu "Jam pulang" di HP, tidak ada alert "pulang belum disetujui" di tablet pintu, tidak ada notifikasi ke TL.
create or replace function pulang_required_(p_emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select setting_int('pulang_approval_on', 1) = 1
     and exists (select 1 from employees where id = p_emp and active and not lp_pintu and role = 'staff' and department = 'Sales')
$$;
revoke execute on function pulang_required_(uuid) from public, anon, authenticated;

-- Tablet pintu: tanda 'pa' (sudah disetujui?) hanya untuk Sales; bagian lain null = tanpa alert.
do $$
declare d text;
begin
  d := pg_get_functiondef('lp_snapshot()'::regprocedure);
  if position('e.department = ''Sales'' and coalesce(w.is_work' in d) = 0 then
    if position('''pa'', case when e.role = ''staff'' and coalesce(w.is_work' in d) = 0 then raise exception 'Pola lp_snapshot tidak ditemukan'; end if;
    execute replace(d, '''pa'', case when e.role = ''staff'' and coalesce(w.is_work',
      '''pa'', case when e.role = ''staff'' and e.department = ''Sales'' and coalesce(w.is_work');
  end if;
end $$;
