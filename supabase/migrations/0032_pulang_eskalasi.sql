-- Izin pulang: notifikasi berjenjang.
--  1) atasan langsung, bila sedang bertugas (sudah absen masuk & belum pulang);
--  2) bila atasan off/cuti → TL bagian yang sama yang sedang bertugas (Sales: zona yang sama, bila kosong: semua TL Sales);
--  3) bila 15 menit belum diproses (atau tidak ada TL bertugas) → Manager yang sedang bertugas (bila kosong: Store Manager).
insert into settings(key, value, label) values
  ('pulang_escalate_minutes', '15', 'Izin pulang naik ke Manager bila belum diproses dalam (menit)')
on conflict (key) do nothing;

alter table pulang_requests add column if not exists stage int not null default 1;
alter table pulang_requests add column if not exists notified uuid[] not null default '{}';
alter table pulang_requests add column if not exists escalated_at timestamptz;

create or replace function on_duty_(p_emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from attendance a join employees e on e.id = a.employee_id
                  where a.employee_id = p_emp and e.active and a.work_date >= local_today() - 1
                    and a.check_in is not null and a.check_out is null and a.check_in > now() - interval '16 hours')
$$;
revoke execute on function on_duty_(uuid) from public, anon, authenticated;

-- Tahap 1: atasan langsung bila bertugas, kalau tidak TL bagian sama yang bertugas.
create or replace function pulang_stage1_(p_emp uuid) returns uuid[]
language plpgsql stable security definer set search_path = public as $$
declare e employees; v uuid[];
begin
  select * into e from employees where id = p_emp;
  if e.supervisor_id is not null and on_duty_(e.supervisor_id) then return array[e.supervisor_id]; end if;
  select array_agg(t.id) into v from employees t
   where t.active and not t.lp_pintu and t.role = 'team_leader' and t.id <> e.id
     and bagian(t.department, t.zone) = bagian(e.department, e.zone) and on_duty_(t.id);
  if v is null and e.department = 'Sales' then
    select array_agg(t.id) into v from employees t
     where t.active and not t.lp_pintu and t.role = 'team_leader' and t.department = 'Sales' and on_duty_(t.id);
  end if;
  return coalesce(v, '{}');
end $$;
revoke execute on function pulang_stage1_(uuid) from public, anon, authenticated;

-- Tahap 2: Manager yang bertugas; bila tidak ada, Store Manager (bertugas, atau semua bila tidak ada yang bertugas).
create or replace function pulang_stage2_() returns uuid[]
language plpgsql stable security definer set search_path = public as $$
declare v uuid[];
begin
  select array_agg(id) into v from employees where active and not lp_pintu and role = 'manager' and on_duty_(id);
  if v is null then select array_agg(id) into v from employees where active and not lp_pintu and role = 'store_manager' and on_duty_(id); end if;
  if v is null then select array_agg(id) into v from employees where active and not lp_pintu and role = 'store_manager'; end if;
  return coalesce(v, '{}');
end $$;
revoke execute on function pulang_stage2_() from public, anon, authenticated;

-- Boleh memproses: yang sudah dinotifikasi, atasan langsung & atasan di atasnya, HR, Store Manager.
create or replace function pulang_can_(p_viewer uuid, r pulang_requests) returns boolean
language sql stable security definer set search_path = public as $$
  select p_viewer = any(r.notified)
      or exists (select 1 from pulang_verifiers_(r.employee_id) v where v = p_viewer)
      or exists (select 1 from employees where id = p_viewer and active and role in ('hr','store_manager'))
$$;
revoke execute on function pulang_can_(uuid, pulang_requests) from public, anon, authenticated;

create or replace function pulang_notify_(p_targets uuid[], p_title text, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  foreach v in array coalesce(p_targets, '{}') loop
    perform push_enqueue(v, 'approval', p_title, p_body, '#/?pulang=1');
  end loop;
end $$;
revoke execute on function pulang_notify_(uuid[], text, text) from public, anon, authenticated;

create or replace function pulang_request() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me employees; v_today date := local_today(); w record; a attendance; r pulang_requests; t uuid[]; st int := 1;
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
  t := pulang_stage1_(v_me.id);
  if cardinality(t) = 0 then t := pulang_stage2_(); st := 2; end if;
  insert into pulang_requests(employee_id, work_date, planned_out, status, requested_at, stage, notified, escalated_at)
  values (v_me.id, v_today, w.t_end, 'pending', now(), st, t, case when st = 2 then now() end)
  on conflict (employee_id, work_date) do update set status = 'pending', requested_at = now(), planned_out = excluded.planned_out,
     decided_by = null, decided_at = null, note = null, stage = excluded.stage, notified = excluded.notified, escalated_at = excluded.escalated_at;
  perform pulang_notify_(t, 'Izin pulang: ' || v_me.name,
    v_me.name || ' (' || bagian(v_me.department, v_me.zone) || ') minta izin pulang ' || to_char(at_local_time_(w.t_end), 'HH24.MI')
    || case when st = 2 then '. Tidak ada TL bertugas.' else '.' end || ' Ketuk untuk menyetujui.');
  return jsonb_build_object('status', 'pending');
end $$;
revoke execute on function pulang_request() from public, anon;
grant execute on function pulang_request() to authenticated;

-- Dijalankan tiap menit: yang belum diproses setelah 15 menit naik ke Manager bertugas.
create or replace function pulang_escalate() returns int
language plpgsql security definer set search_path = public as $$
declare r pulang_requests; t uuid[]; e employees; n int := 0;
begin
  for r in select * from pulang_requests where status = 'pending' and stage = 1
             and requested_at <= now() - make_interval(mins => setting_int('pulang_escalate_minutes', 15))
             and work_date >= local_today() - 1 for update skip locked loop
    t := array(select x from unnest(pulang_stage2_()) x where not x = any(r.notified));
    update pulang_requests set stage = 2, escalated_at = now(), notified = r.notified || t where id = r.id;
    select * into e from employees where id = r.employee_id;
    perform pulang_notify_(t, 'Izin pulang belum diproses: ' || e.name,
      e.name || ' (' || bagian(e.department, e.zone) || ') minta izin pulang ' || to_char(at_local_time_(r.planned_out), 'HH24.MI')
      || ', belum diproses ' || setting_int('pulang_escalate_minutes', 15) || ' menit. Ketuk untuk menyetujui.');
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function pulang_escalate() from public, anon, authenticated;

create or replace function pulang_pending() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', e.name, 'bagian', bagian(e.department, e.zone),
           'shift', (select shift_name from shift_window(e.id, p.work_date)), 'planned_out', p.planned_out,
           'requested_at', p.requested_at, 'out_at', p.out_at, 'out_unapproved', p.out_unapproved, 'stage', p.stage,
           'mine', my_emp_id() = e.supervisor_id)
         order by p.requested_at), '[]')
    from pulang_requests p join employees e on e.id = p.employee_id
   where p.status = 'pending' and p.work_date >= local_today() - 1
     and (my_emp_id() = any(p.notified) or my_emp_id() = e.supervisor_id
          or exists (select 1 from employees m where m.id = my_emp_id() and m.role = 'store_manager'))
$$;
revoke execute on function pulang_pending() from public, anon;
grant execute on function pulang_pending() to authenticated;

create or replace function pulang_decide(p_ids bigint[], p_ok boolean, p_card text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_me employees; r pulang_requests; n int := 0; m int := 0;
begin
  select * into v_me from employees where id = my_emp_id() and active;
  if v_me.id is null then raise exception 'Akun tidak dikenal'; end if;
  if v_me.role not in ('hr','store_manager') then
    if p_card is null or (select id from emp_by_qr(p_card) limit 1) is distinct from v_me.id then
      raise exception 'ID card tidak cocok. Scan ID card milik Anda sendiri.'; end if;
  end if;
  for r in select * from pulang_requests where id = any(p_ids) order by id for update loop
    if r.status <> 'pending' or not pulang_can_(v_me.id, r) then m := m + 1; continue; end if;
    update pulang_requests set status = case when p_ok then 'approved' else 'rejected' end, decided_by = v_me.id, decided_at = now(),
      note = nullif(trim(p_note), ''), out_unapproved = case when p_ok then false else out_unapproved end
     where id = r.id;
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

-- Scan pulang tanpa approval: beri tahu yang sedang memegang izinnya (atau jalur tahap 1/2 bila belum pernah minta).
create or replace function attendance_pulang_() returns trigger
language plpgsql security definer set search_path = public as $$
declare r pulang_requests; w record; e employees; t uuid[];
begin
  if new.check_out is null or old.check_out is not null or not pulang_required_(new.employee_id) then return new; end if;
  select * into w from shift_window(new.employee_id, new.work_date);
  if not coalesce(w.is_work, false) then return new; end if;
  select * into r from pulang_requests where employee_id = new.employee_id and work_date = new.work_date;
  if r.id is not null and r.status = 'approved' then
    update pulang_requests set out_at = new.check_out where id = r.id;
    return new;
  end if;
  t := case when r.id is not null and cardinality(r.notified) > 0 then r.notified else pulang_stage1_(new.employee_id) end;
  if cardinality(t) = 0 then t := pulang_stage2_(); end if;
  insert into pulang_requests(employee_id, work_date, planned_out, status, out_at, out_unapproved, notified)
  values (new.employee_id, new.work_date, w.t_end, 'tanpa', new.check_out, true, t)
  on conflict (employee_id, work_date) do update set out_at = excluded.out_at, out_unapproved = true;
  select * into e from employees where id = new.employee_id;
  perform pulang_notify_(t, 'Pulang tanpa approval',
    e.name || ' scan pulang ' || to_char(at_local_time_(new.check_out), 'HH24.MI') || ' sebelum izin pulang disetujui.');
  return new;
end $$;
revoke execute on function attendance_pulang_() from public, anon, authenticated;

-- Beranda staff: tampilkan siapa yang sedang menunggu memproses.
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
        'waiting', (select string_agg(n.name || ' (' || role_label(n.role) || ')', ', ') from employees n where n.id = any(r.notified)),
        'stage', r.stage, 'escalate_min', setting_int('pulang_escalate_minutes', 15),
        'status', r.status, 'requested_at', r.requested_at, 'decided_at', r.decided_at, 'note', r.note,
        'decided_by', (select name || ' (' || role_label(role) || ')' from employees where id = r.decided_by)) end,
    'besok', jsonb_build_object('date', v_today + 1, 'code', b.shift_code, 'name', b.shift_name, 'is_work', b.is_work,
        'start', b.t_start, 'end', b.t_end));
end $$;
revoke execute on function my_day() from public, anon;
grant execute on function my_day() to authenticated;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'absensi-pulang-eskalasi';
  perform cron.schedule('absensi-pulang-eskalasi', '* * * * *', 'select public.pulang_escalate()');
exception when others then raise notice 'pg_cron tidak tersedia: %', sqlerrm;
end $$;
