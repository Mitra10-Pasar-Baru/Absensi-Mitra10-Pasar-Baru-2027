-- 0012: Shift Lembur (permintaan Erik, 9 Des 2026).
-- Kode LB, jam tetap, dipilih di Susun jadwal seperti P/S/M dan menggantikan shift hari itu.
-- Jamnya bisa diubah oleh Team Leader, Store Manager, HR (dan Manager); langsung berlaku,
-- tercatat di audit log. Aman dijalankan ulang.
insert into shifts(code, name, start_time, end_time, is_work, color)
values ('LB', 'Lembur', '08:00', '17:00', true, 'orange')
on conflict (code) do nothing;

create or replace function set_overtime_shift(p_start time, p_end time) returns void
language plpgsql security definer set search_path = public as $$
declare v_me employees; v_old shifts;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  if v_me.id is null or v_me.role not in ('team_leader','store_manager','hr','manager') then
    raise exception 'Hanya Team Leader, Store Manager, HR, atau Manager yang bisa mengatur jam lembur';
  end if;
  if p_start is null or p_end is null then raise exception 'Isi jam mulai dan jam selesai lembur'; end if;
  if p_start = p_end then raise exception 'Jam mulai dan selesai lembur tidak boleh sama'; end if;
  select * into v_old from shifts where code = 'LB' for update;
  if not found then raise exception 'Shift Lembur belum ada'; end if;
  update shifts set start_time = p_start, end_time = p_end, is_work = true where code = 'LB';
  perform audit('Mengubah jam shift Lembur', jsonb_build_object(
    'sebelum', to_char(v_old.start_time,'HH24:MI') || '–' || to_char(v_old.end_time,'HH24:MI'),
    'sesudah', to_char(p_start,'HH24:MI') || '–' || to_char(p_end,'HH24:MI')));
end $$;
revoke all on function set_overtime_shift(time, time) from public, anon;
grant execute on function set_overtime_shift(time, time) to authenticated;
