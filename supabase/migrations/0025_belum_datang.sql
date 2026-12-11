-- Peringatan "karyawan belum datang": notifikasi ke TL X menit setelah shift mulai,
-- peringatan kedua ke Manager setelah 60 menit, ringkasan opsional ke Store Manager pukul 08.00.
insert into settings(key, value, label) values
  ('late_alert_on', '1', 'Peringatan belum datang aktif (1/0)'),
  ('late_alert_minutes', '15', 'Peringatan belum datang: menit setelah shift mulai'),
  ('late_alert_mgr', '1', 'Peringatan kedua ke Manager setelah 60 menit (1/0)'),
  ('late_alert_sm', '0', 'Ringkasan belum datang ke Store Manager 08.00 (1/0)')
on conflict (key) do nothing;

alter table push_prefs add column if not exists belum_datang boolean not null default true;

create table if not exists late_alerts (
  work_date date not null, start_time time not null, stage int not null, recipient uuid not null references employees(id) on delete cascade,
  sent_at timestamptz not null default now(), n int,
  primary key (work_date, start_time, stage, recipient)
);
alter table late_alerts enable row level security;
revoke all on late_alerts from anon, authenticated;

-- Status hari ini untuk setiap karyawan yang terjadwal kerja di shift yang sudah mulai.
create or replace function late_today_(p_now timestamptz default now())
returns table(emp_id uuid, name text, department text, zone text, shift_name text, start_time time, start_ts timestamptz,
              status text, req_id bigint, req_type text, last_txt text)
language sql stable security definer set search_path = public as $$
  with d as (select (p_now at time zone 'Asia/Jakarta')::date as day)
  select e.id, e.name, e.department, e.zone, s.name, s.start_time, at_local(d.day, s.start_time),
    case
      when exists (select 1 from attendance a where a.employee_id = e.id and a.work_date = d.day and a.check_in is not null) then 'hadir'
      when exists (select 1 from door_exits x where x.employee_id = e.id and x.work_date = d.day and x.kind = 'dinas_luar') then 'dinas luar'
      else coalesce((select case r.type::text when 'cuti' then 'cuti' when 'sakit' then 'sakit' when 'izin' then 'izin' else 'dinas luar' end
                       from requests r where r.employee_id = e.id and r.status = 'approved'
                        and r.type::text in ('cuti','sakit','izin','dinas_luar') and d.day between r.date_from and coalesce(r.date_to, r.date_from)
                      order by r.id desc limit 1), 'belum datang')
    end,
    (select r.id from requests r where r.employee_id = e.id and r.status = 'pending' and d.day between r.date_from and coalesce(r.date_to, r.date_from)
      and r.type::text in ('cuti','sakit','izin','dinas_luar','tukar_jadwal','koreksi_absen') order by r.id desc limit 1),
    (select r.type::text from requests r where r.employee_id = e.id and r.status = 'pending' and d.day between r.date_from and coalesce(r.date_to, r.date_from)
      and r.type::text in ('cuti','sakit','izin','dinas_luar','tukar_jadwal','koreksi_absen') order by r.id desc limit 1),
    (select 'Terakhir absen: ' || case when a.work_date = d.day - 1 then 'kemarin' else to_char(a.work_date, 'DD/MM') end
            || case when a.check_out is not null then ' pulang ' || to_char(a.check_out at time zone 'Asia/Jakarta', 'HH24.MI')
                    else ' masuk ' || to_char(a.check_in at time zone 'Asia/Jakarta', 'HH24.MI') end
       from attendance a where a.employee_id = e.id and a.work_date < d.day and a.check_in is not null order by a.work_date desc limit 1)
  from d
  join schedules sc on sc.work_date = d.day
  join shifts s on s.code = sc.shift_code and s.is_work and s.start_time is not null
  join employees e on e.id = sc.employee_id and e.active and not e.lp_pintu
  where at_local(d.day, s.start_time) <= p_now
$$;
revoke execute on function late_today_(timestamptz) from public, anon, authenticated;

-- Penerima peringatan pertama: TL yang timnya mencakup karyawan itu; bila tidak ada, atasan langsung.
create or replace function late_tl_for_(p_emp uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  with tl as (select t.id from employees t where t.active and t.role = 'team_leader' and t.id <> p_emp and p_emp in (select team_ids(t.id)))
  select id from tl
  union all
  select e.supervisor_id from employees e join employees s on s.id = e.supervisor_id and s.active
   where e.id = p_emp and not exists (select 1 from tl)
$$;
revoke execute on function late_tl_for_(uuid) from public, anon, authenticated;

create or replace function names_short_(p text[]) returns text language sql immutable as $$
  select case when cardinality(p) <= 4 then array_to_string(p, ', ')
              else array_to_string(p[1:3], ', ') || ' dan ' || (cardinality(p) - 3) || ' lainnya' end
$$;

-- Dijalankan pg_cron setiap 5 menit.
create or replace function late_alert_check(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare v_day date := (p_now at time zone 'Asia/Jakarta')::date; v_min int := setting_int('late_alert_minutes', 15);
        r record; n int := 0; v_tm time := (p_now at time zone 'Asia/Jakarta')::time;
begin
  if setting_int('late_alert_on', 1) <> 1 then return 0; end if;
  -- Tahap 1: ke TL, X menit setelah shift mulai (jendela 2 jam agar tidak menyusul terlalu lambat).
  for r in
    with m as (select * from late_today_(p_now) where status = 'belum datang'
                and p_now >= start_ts + make_interval(mins => v_min) and p_now < start_ts + make_interval(mins => v_min + 120)),
    t as (select m.*, rc from m cross join lateral late_tl_for_(m.emp_id) rc)
    select rc, start_time, min(shift_name) sh, array_agg(name order by name) nm, count(*) c,
           (select bagian(x.department, x.zone) from employees x where x.id = rc) bg
      from t group by rc, start_time
  loop
    insert into late_alerts(work_date, start_time, stage, recipient, n) values (v_day, r.start_time, 1, r.rc, r.c) on conflict do nothing;
    if found then
      perform push_enqueue(r.rc, 'belum_datang', '⏰ ' || r.c || ' orang ' || coalesce(r.bg, 'tim Anda') || ' belum datang',
        'Shift ' || r.sh || ' ' || to_char(r.start_time, 'HH24.MI') || ' · sudah lewat ' || v_min || ' menit: ' || names_short_(r.nm) || '.',
        '#/belum-datang?jam=' || to_char(r.start_time, 'HH24:MI'));
      n := n + 1;
    end if;
  end loop;
  -- Tahap 2: ke Manager, 60 menit setelah shift mulai.
  if setting_int('late_alert_mgr', 1) = 1 then
    for r in
      with m as (select * from late_today_(p_now) where status = 'belum datang'
                  and p_now >= start_ts + interval '60 minutes' and p_now < start_ts + interval '180 minutes'),
      t as (select m.*, a rc from m cross join lateral ancestor_ids(m.emp_id) a
             where exists (select 1 from employees x where x.id = a and x.active and x.role = 'manager'))
      select rc, start_time, min(shift_name) sh, array_agg(name || ' (' || coalesce(bagian(department, zone), '-') || ')' order by name) nm, count(*) c
        from t group by rc, start_time
    loop
      insert into late_alerts(work_date, start_time, stage, recipient, n) values (v_day, r.start_time, 2, r.rc, r.c) on conflict do nothing;
      if found then
        perform push_enqueue(r.rc, 'belum_datang', '⏰ ' || r.c || ' orang masih belum datang (60 menit)',
          'Shift ' || r.sh || ' ' || to_char(r.start_time, 'HH24.MI') || ': ' || names_short_(r.nm) || '.',
          '#/belum-datang?jam=' || to_char(r.start_time, 'HH24:MI'));
        n := n + 1;
      end if;
    end loop;
  end if;
  -- Tahap 3: ringkasan ke Store Manager pukul 08.00 (opsional).
  if setting_int('late_alert_sm', 0) = 1 and v_tm >= time '08:00' and v_tm < time '10:00' then
    for r in
      with m as (select * from late_today_(p_now) where status = 'belum datang' and p_now >= start_ts + make_interval(mins => v_min)),
      g as (select coalesce(bagian(department, zone), '-') bg, count(*) c from m group by 1)
      select x.id rc, (select sum(c) from g) tot, (select string_agg(bg || ' ' || c, ', ' order by c desc) from g) det
        from employees x where x.active and x.role = 'store_manager'
    loop
      if coalesce(r.tot, 0) > 0 then
        insert into late_alerts(work_date, start_time, stage, recipient, n) values (v_day, time '08:00', 3, r.rc, r.tot) on conflict do nothing;
        if found then
          perform push_enqueue(r.rc, 'belum_datang', '⏰ Ringkasan 08.00: ' || r.tot || ' orang belum datang', r.det || '.', '#/belum-datang');
          n := n + 1;
        end if;
      end if;
    end loop;
  end if;
  delete from late_alerts where work_date < v_day - 14;
  return n;
end $$;
revoke execute on function late_alert_check(timestamptz) from public, anon, authenticated;

-- Daftar untuk halaman "Belum datang": tim saya (TL), bawahan (Manager), semua (HR/SM).
create or replace function late_list(p_jam text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_me employees;
begin
  select * into v_me from employees where id = my_emp_id();
  if v_me.id is null then raise exception 'Akun tidak dikenal'; end if;
  return (
    with l as (select * from late_today_() where (p_jam is null or to_char(start_time, 'HH24:MI') = p_jam)),
    vis as (select l.* from l where v_me.role in ('hr','store_manager')
              or l.emp_id in (select team_ids(v_me.id)) or l.emp_id in (select subordinate_ids(v_me.id)))
    select jsonb_build_object(
      'now', now(), 'minutes', setting_int('late_alert_minutes', 15),
      'missing', coalesce((select jsonb_agg(jsonb_build_object('id', emp_id, 'name', name, 'bagian', bagian(department, zone), 'shift', shift_name,
          'start', to_char(start_time, 'HH24:MI'), 'late', floor(extract(epoch from now() - start_ts) / 60), 'req_id', req_id, 'req_type', req_type, 'last', last_txt)
          order by start_time, name) from vis where status = 'belum datang'), '[]'),
      'excluded', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'status', status) order by name) from vis where status not in ('belum datang','hadir')), '[]'),
      'arrived', (select count(*) from vis where status = 'hadir'))
  );
end $$;
revoke execute on function late_list(text) from public, anon;
grant execute on function late_list(text) to authenticated;

-- Preferensi notifikasi: jenis baru "belum_datang".
create or replace function push_enqueue(p_emp uuid, p_kind text, p_title text, p_body text, p_url text) returns void
language plpgsql security definer set search_path = public as $$
declare ok boolean := true; pr push_prefs;
begin
  if p_emp is null then return; end if;
  if not exists (select 1 from push_subscriptions where employee_id = p_emp) then return; end if;
  select * into pr from push_prefs where employee_id = p_emp;
  if pr.employee_id is not null then
    ok := case p_kind when 'approval' then pr.approval when 'keputusan' then pr.keputusan when 'jadwal_tl' then pr.jadwal_tl
                      when 'reset' then pr.reset when 'jadwal' then pr.jadwal when 'belum_datang' then pr.belum_datang else true end;
  elsif p_kind = 'jadwal' then ok := false;
  end if;
  if ok then insert into push_outbox(employee_id, kind, title, body, url) values (p_emp, p_kind, p_title, p_body, p_url); end if;
end $$;
revoke execute on function push_enqueue(uuid, text, text, text, text) from public, anon, authenticated;

create or replace function push_set_prefs(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_me uuid := my_emp_id();
begin
  insert into push_prefs(employee_id) values (v_me) on conflict do nothing;
  update push_prefs set
    approval = coalesce((p->>'approval')::boolean, approval), keputusan = coalesce((p->>'keputusan')::boolean, keputusan),
    jadwal_tl = coalesce((p->>'jadwal_tl')::boolean, jadwal_tl), reset = coalesce((p->>'reset')::boolean, reset),
    jadwal = coalesce((p->>'jadwal')::boolean, jadwal), belum_datang = coalesce((p->>'belum_datang')::boolean, belum_datang)
  where employee_id = v_me;
end $$;

create or replace function push_status(p_endpoint text default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'devices', (select count(*) from push_subscriptions where employee_id = my_emp_id()),
    'this_device', exists (select 1 from push_subscriptions where employee_id = my_emp_id() and endpoint = p_endpoint),
    'prefs', coalesce((select to_jsonb(p) - 'employee_id' from push_prefs p where employee_id = my_emp_id()),
      jsonb_build_object('approval', true, 'keputusan', true, 'jadwal_tl', true, 'reset', true, 'jadwal', false, 'belum_datang', true)))
$$;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'absensi-belum-datang';
  perform cron.schedule('absensi-belum-datang', '*/5 * * * *', 'select public.late_alert_check()');
exception when others then raise notice 'pg_cron tidak tersedia: %', sqlerrm;
end $$;
