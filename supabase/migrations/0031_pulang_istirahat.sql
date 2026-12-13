-- Beranda: info istirahat, jadwal besok, dan aturan baru: jam pulang staff wajib disetujui atasan.
-- Scan pulang tanpa approval tetap tercatat, ditandai "tanpa approval", dan atasan diberi notifikasi.

insert into settings(key, value, label) values
  ('pulang_approval_on', '1', 'Jam pulang staff wajib disetujui atasan (1 = ya, 0 = tidak)'),
  ('pulang_window_minutes', '30', 'Izin pulang bisa diminta mulai (menit sebelum jadwal pulang)')
on conflict (key) do nothing;

create table if not exists pulang_requests (
  id             bigint generated always as identity primary key,
  employee_id    uuid not null references employees(id) on delete cascade,
  work_date      date not null,
  planned_out    timestamptz,
  status         text not null default 'pending' check (status in ('pending','approved','rejected','tanpa')),
  requested_at   timestamptz,
  decided_by     uuid references employees(id) on delete set null,
  decided_at     timestamptz,
  note           text,
  out_at         timestamptz,
  out_unapproved boolean not null default false,
  unique (employee_id, work_date)
);
create index if not exists pulang_req_status_idx on pulang_requests(status, work_date);
create index if not exists pulang_req_dec_idx on pulang_requests(decided_by);
alter table pulang_requests enable row level security;
revoke all on pulang_requests from anon, authenticated;

-- Yang boleh menyetujui: atasan langsung, atasan-atasannya, dan Store Manager.
create or replace function pulang_verifiers_(p_emp uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  with s as (select supervisor_id from employees where id = p_emp)
  select supervisor_id from s where supervisor_id is not null
  union select ancestor_ids(supervisor_id) from s where supervisor_id is not null
  union select id from employees where active and not lp_pintu and role = 'store_manager'
$$;
revoke execute on function pulang_verifiers_(uuid) from public, anon, authenticated;

create or replace function pulang_required_(p_emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select setting_int('pulang_approval_on', 1) = 1
     and exists (select 1 from employees where id = p_emp and active and not lp_pintu and role = 'staff')
$$;
revoke execute on function pulang_required_(uuid) from public, anon, authenticated;

-- Data Beranda: istirahat hari ini, status izin pulang, jadwal besok.
create or replace function my_day() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_me uuid := my_emp_id(); v_today date := local_today(); w record; b record; x door_exits; r pulang_requests;
        v_brk int := setting_int('break_minutes', 60); v_win int := setting_int('pulang_window_minutes', 30); a attendance;
begin
  if v_me is null then return null; end if;
  select * into w from shift_window(v_me, v_today);
  select * into b from shift_window(v_me, v_today + 1);
  select * into x from door_exits where employee_id = v_me and kind = 'istirahat' and work_date = v_today order by out_at desc limit 1;
  select * into r from pulang_requests where employee_id = v_me and work_date = v_today;
  select * into a from attendance where employee_id = v_me and work_date = v_today;
  return jsonb_build_object(
    'now', now(),
    'break', case when x.id is not null then jsonb_build_object('out_at', x.out_at, 'back_at', x.back_at, 'minutes', v_brk,
                 'due', x.out_at + make_interval(mins => v_brk)) else jsonb_build_object('minutes', v_brk) end,
    'pulang', case when pulang_required_(v_me) and w.is_work and w.t_end is not null then jsonb_build_object(
        'planned_out', w.t_end, 'from', w.t_end - make_interval(mins => v_win),
        'checked_in', a.check_in is not null, 'checked_out', a.check_out,
        'supervisor', (select s.name from employees e join employees s on s.id = e.supervisor_id where e.id = v_me),
        'status', r.status, 'requested_at', r.requested_at, 'decided_at', r.decided_at, 'note', r.note,
        'decided_by', (select name || ' (' || role_label(role) || ')' from employees where id = r.decided_by)) end,
    'besok', jsonb_build_object('date', v_today + 1, 'code', b.shift_code, 'name', b.shift_name, 'is_work', b.is_work,
        'start', b.t_start, 'end', b.t_end));
end $$;
revoke execute on function my_day() from public, anon;
grant execute on function my_day() to authenticated;

create or replace function pulang_request() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me employees; v_today date := local_today(); w record; a attendance; r pulang_requests; v uuid; n int;
begin
  select * into v_me from employees where id = my_emp_id() and active;
  if v_me.id is null then raise exception 'Akun tidak dikenal'; end if;
  if not pulang_required_(v_me.id) then raise exception 'Izin pulang hanya untuk staff'; end if;
  select * into w from shift_window(v_me.id, v_today);
  if not coalesce(w.is_work, false) or w.t_end is null then raise exception 'Tidak ada jadwal kerja hari ini'; end if;
  select * into a from attendance where employee_id = v_me.id and work_date = v_today;
  if a.check_in is null then raise exception 'Anda belum absen masuk hari ini'; end if;
  if now() < w.t_end - make_interval(mins => setting_int('pulang_window_minutes', 30)) then
    raise exception 'Izin pulang bisa diminta mulai %', to_char(at_local_time_(w.t_end - make_interval(mins => setting_int('pulang_window_minutes', 30))), 'HH24.MI');
  end if;
  select * into r from pulang_requests where employee_id = v_me.id and work_date = v_today for update;
  if r.id is not null and r.status in ('pending','approved') then return jsonb_build_object('status', r.status); end if;
  insert into pulang_requests(employee_id, work_date, planned_out, status, requested_at)
  values (v_me.id, v_today, w.t_end, 'pending', now())
  on conflict (employee_id, work_date) do update set status = 'pending', requested_at = now(), planned_out = excluded.planned_out,
     decided_by = null, decided_at = null, note = null;
  for v in select * from pulang_verifiers_(v_me.id) loop
    select count(*) into n from pulang_requests p where p.status = 'pending' and p.work_date = v_today
       and exists (select 1 from pulang_verifiers_(p.employee_id) q where q = v);
    perform push_enqueue(v, 'approval', n || ' staff minta izin pulang',
      v_me.name || ' minta izin pulang ' || to_char(at_local_time_(w.t_end), 'HH24.MI') || '. Ketuk untuk menyetujui.', '#/?pulang=1');
  end loop;
  return jsonb_build_object('status', 'pending');
end $$;
revoke execute on function pulang_request() from public, anon;
grant execute on function pulang_request() to authenticated;

-- jam lokal WIB dari timestamptz (untuk teks)
create or replace function at_local_time_(t timestamptz) returns timestamp
language sql immutable as $$ select t at time zone 'Asia/Jakarta' $$;

create or replace function pulang_pending() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', e.name, 'bagian', bagian(e.department, e.zone),
           'shift', (select shift_name from shift_window(e.id, p.work_date)), 'planned_out', p.planned_out,
           'requested_at', p.requested_at, 'out_at', p.out_at, 'out_unapproved', p.out_unapproved)
         order by p.requested_at), '[]')
    from pulang_requests p join employees e on e.id = p.employee_id
   where p.status = 'pending' and p.work_date >= local_today() - 1
     and exists (select 1 from pulang_verifiers_(p.employee_id) v where v = my_emp_id())
$$;
revoke execute on function pulang_pending() from public, anon;
grant execute on function pulang_pending() to authenticated;

create or replace function pulang_decide(p_ids bigint[], p_ok boolean, p_card text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_me employees; r pulang_requests; e employees; n int := 0; m int := 0;
begin
  select * into v_me from employees where id = my_emp_id() and active;
  if v_me.id is null then raise exception 'Akun tidak dikenal'; end if;
  if v_me.role not in ('hr','store_manager') then
    if p_card is null or (select id from emp_by_qr(p_card) limit 1) is distinct from v_me.id then
      raise exception 'ID card tidak cocok. Scan ID card milik Anda sendiri.'; end if;
  end if;
  for r in select * from pulang_requests where id = any(p_ids) order by id for update loop
    if r.status <> 'pending' or not exists (select 1 from pulang_verifiers_(r.employee_id) v where v = v_me.id) then m := m + 1; continue; end if;
    update pulang_requests set status = case when p_ok then 'approved' else 'rejected' end, decided_by = v_me.id, decided_at = now(),
      note = nullif(trim(p_note), ''), out_unapproved = case when p_ok then false else out_unapproved end
     where id = r.id;
    select * into e from employees where id = r.employee_id;
    perform push_enqueue(r.employee_id, 'keputusan', case when p_ok then 'Izin pulang disetujui' else 'Izin pulang ditolak' end,
      case when p_ok then 'Disetujui ' || v_me.name || '. Silakan scan pulang di tablet pintu.'
           else 'Ditolak ' || v_me.name || coalesce(': ' || nullif(trim(p_note), ''), '') end, '#/');
    n := n + 1;
  end loop;
  if n > 0 then
    perform audit(case when p_ok then 'Izin pulang disetujui' else 'Izin pulang ditolak' end, jsonb_build_object('jumlah', n, 'catatan', p_note));
  end if;
  return jsonb_build_object('done', n, 'skipped', m);
end $$;
revoke execute on function pulang_decide(bigint[], boolean, text, text) from public, anon;
grant execute on function pulang_decide(bigint[], boolean, text, text) to authenticated;

-- Scan pulang staff tanpa approval: tetap tercatat, ditandai, atasan diberi tahu.
create or replace function attendance_pulang_() returns trigger
language plpgsql security definer set search_path = public as $$
declare r pulang_requests; w record; e employees; v uuid;
begin
  if new.check_out is null or old.check_out is not null or not pulang_required_(new.employee_id) then return new; end if;
  select * into w from shift_window(new.employee_id, new.work_date);
  if not coalesce(w.is_work, false) then return new; end if;
  select * into r from pulang_requests where employee_id = new.employee_id and work_date = new.work_date;
  if r.id is not null and r.status = 'approved' then
    update pulang_requests set out_at = new.check_out where id = r.id;
    return new;
  end if;
  insert into pulang_requests(employee_id, work_date, planned_out, status, out_at, out_unapproved)
  values (new.employee_id, new.work_date, w.t_end, 'tanpa', new.check_out, true)
  on conflict (employee_id, work_date) do update set out_at = excluded.out_at, out_unapproved = true;
  select * into e from employees where id = new.employee_id;
  for v in select * from pulang_verifiers_(new.employee_id) loop
    if v = e.supervisor_id then
      perform push_enqueue(v, 'approval', 'Pulang tanpa approval',
        e.name || ' scan pulang ' || to_char(at_local_time_(new.check_out), 'HH24.MI') || ' sebelum izin pulang disetujui.', '#/?pulang=1');
    end if;
  end loop;
  return new;
end $$;
revoke execute on function attendance_pulang_() from public, anon, authenticated;
drop trigger if exists attendance_pulang on attendance;
create trigger attendance_pulang after update of check_out on attendance
  for each row execute function attendance_pulang_();

-- Snapshot tablet pintu: 'pa' = izin pulang staff hari ini sudah disetujui (null = tidak perlu).
do $$
declare d text;
begin
  d := pg_get_functiondef('lp_snapshot()'::regprocedure);
  if position('''pa''' in d) = 0 then
    if position('''izin'', izin_today(e.id, v_today)' in d) = 0 then raise exception 'Pola lp_snapshot tidak ditemukan'; end if;
    execute replace(d, '''izin'', izin_today(e.id, v_today)',
      '''izin'', izin_today(e.id, v_today), ''pa'', case when e.role = ''staff'' and coalesce(w.is_work, false) and setting_int(''pulang_approval_on'', 1) = 1 then exists (select 1 from pulang_requests p where p.employee_id = e.id and p.work_date = v_today and p.status = ''approved'') end');
  end if;
end $$;
