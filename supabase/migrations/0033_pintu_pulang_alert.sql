-- Tablet pintu: peringatan + suara saat staff scan pulang sebelum izin pulang disetujui.
alter table pulang_requests add column if not exists door_ack_at timestamptz;
alter table pulang_requests add column if not exists door_ack_by uuid references employees(id) on delete set null;
create index if not exists pulang_req_ack_idx on pulang_requests(door_ack_by);

-- Daftar pulang tanpa approval hari ini (untuk filter di tablet).
create or replace function lp_pulang_flags(p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_lp() and my_role() not in ('hr','store_manager','manager') then raise exception 'Tidak diizinkan'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('nik', e.nik, 'status', p.status, 'out_at', p.out_at, 'ack_at', p.door_ack_at))
    from pulang_requests p join employees e on e.id = p.employee_id
   where p.work_date = coalesce(p_date, local_today()) and p.out_unapproved), '[]');
end $$;
revoke execute on function lp_pulang_flags(date) from public, anon;
grant execute on function lp_pulang_flags(date) to authenticated;

create or replace function lp_pulang_ack(p_nik text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_lp() then raise exception 'Hanya akun LP-PK'; end if;
  update pulang_requests p set door_ack_at = now(), door_ack_by = my_emp_id()
    from employees e where e.id = p.employee_id and e.nik = p_nik and p.work_date >= local_today() - 1 and p.door_ack_at is null;
end $$;
revoke execute on function lp_pulang_ack(text) from public, anon;
grant execute on function lp_pulang_ack(text) to authenticated;

-- Snapshot: status izin pulang ('ps') dan nama atasan ('sup') untuk teks peringatan.
do $$
declare d text;
begin
  d := pg_get_functiondef('lp_snapshot()'::regprocedure);
  if position('''ps''' in d) = 0 then
    if position('''pa'', case when' in d) = 0 then raise exception 'Pola lp_snapshot tidak ditemukan'; end if;
    execute replace(d, '''pa'', case when',
      '''ps'', (select p.status from pulang_requests p where p.employee_id = e.id and p.work_date = v_today), ''sup'', (select s.name from employees s where s.id = e.supervisor_id), ''pa'', case when');
  end if;
end $$;
