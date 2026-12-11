-- Laporan ringkasan absensi hari berjalan (30 menit setelah shift mulai) + keterangan TL untuk yang belum scan.
insert into settings(key, value, label) values ('daily_summary_on', '1', 'Laporan ringkasan 30 menit setelah shift mulai (1/0)')
on conflict (key) do nothing;
alter table push_prefs add column if not exists ringkasan boolean not null default true;
alter table requests add column if not exists via_tl boolean not null default false;
alter table requests add column if not exists old_shift text;

-- Shift asal saat tukar shift disetujui (sebelum jadwal diganti).
create or replace function requests_old_shift_() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.type = 'tukar_jadwal' and new.status = 'approved' and old.status is distinct from 'approved' and new.old_shift is null then
    new.old_shift := (select shift_code from schedules where employee_id = new.employee_id and work_date = new.date_from);
  end if;
  return new;
end $$;
drop trigger if exists requests_old_shift on requests;
create trigger requests_old_shift before update on requests for each row execute function requests_old_shift_();

create table if not exists tl_notes (
  employee_id uuid not null references employees(id) on delete cascade,
  work_date date not null,
  reason text not null check (reason in ('sakit','izin','tanpa_ket')),
  note text, orig_shift text references shifts(code) on update cascade,
  request_id bigint references requests(id) on delete set null,
  by_emp uuid references employees(id) on delete set null, at timestamptz not null default now(),
  primary key (employee_id, work_date)
);
create index if not exists tl_notes_by_idx on tl_notes(by_emp);
create index if not exists tl_notes_req_idx on tl_notes(request_id);
create index if not exists tl_notes_shift_idx on tl_notes(orig_shift);
alter table tl_notes enable row level security;
revoke all on tl_notes from anon, authenticated;

-- Baris per karyawan terjadwal kerja hari ini (shift asal dipakai bila TL memberi keterangan sakit/izin).
create or replace function day_rows_(p_now timestamptz default now())
returns table(emp_id uuid, name text, department text, zone text, bagian text, shift_name text, start_time time, start_ts timestamptz,
              started boolean, cat text, late_min int, check_in timestamptz, reason text, note text, note_by text, note_at timestamptz,
              req_id bigint, req_type text, last_txt text, swap jsonb)
language sql stable security definer set search_path = public as $$
  with d as (select (p_now at time zone 'Asia/Jakarta')::date as day),
  sch as (select sc.employee_id, coalesce(n.orig_shift, sc.shift_code) code, sc.shift_code cur, n.reason, n.note, n.by_emp, n.at
            from d join schedules sc on sc.work_date = d.day
            left join tl_notes n on n.employee_id = sc.employee_id and n.work_date = d.day)
  select e.id, e.name, e.department, e.zone, bagian(e.department, e.zone), s.name, s.start_time, at_local(d.day, s.start_time),
    at_local(d.day, s.start_time) <= p_now,
    case when a.check_in is not null then case when coalesce(a.late_minutes, 0) > 0 then 'terlambat' else 'sesuai' end
         when exists (select 1 from door_exits x where x.employee_id = e.id and x.work_date = d.day and x.kind = 'dinas_luar') then 'dinas_luar'
         else coalesce((select case r.type::text when 'dinas_luar' then 'dinas_luar' else r.type::text end from requests r
                         where r.employee_id = e.id and r.status = 'approved' and not r.via_tl
                           and r.type::text in ('cuti','sakit','izin','dinas_luar') and d.day between r.date_from and r.date_to
                         order by r.id desc limit 1), 'belum') end,
    a.late_minutes, a.check_in,
    case when a.check_in is null then sch.reason end, sch.note, (select b.name from employees b where b.id = sch.by_emp), sch.at,
    (select r.id from requests r where r.employee_id = e.id and r.status = 'pending' and d.day between r.date_from and r.date_to
       and r.type::text in ('cuti','sakit','izin','dinas_luar','koreksi_absen') order by r.id desc limit 1),
    (select r.type::text from requests r where r.employee_id = e.id and r.status = 'pending' and d.day between r.date_from and r.date_to
       and r.type::text in ('cuti','sakit','izin','dinas_luar','koreksi_absen') order by r.id desc limit 1),
    (select 'Terakhir absen: ' || case when a2.work_date = d.day - 1 then 'kemarin' else to_char(a2.work_date, 'DD/MM') end
            || case when a2.check_out is not null then ' pulang ' || to_char(a2.check_out at time zone 'Asia/Jakarta', 'HH24.MI')
                    else ' masuk ' || to_char(a2.check_in at time zone 'Asia/Jakarta', 'HH24.MI') end
       from attendance a2 where a2.employee_id = e.id and a2.work_date < d.day and a2.check_in is not null order by a2.work_date desc limit 1),
    (select jsonb_build_object('id', r.id, 'status', r.status,
        'from', (select f.name || coalesce(' ' || to_char(f.start_time, 'HH24.MI'), '') from shifts f where f.code = case when r.status = 'approved' then r.old_shift else sch.cur end),
        'to', (select t.name || coalesce(' ' || to_char(t.start_time, 'HH24.MI'), '') from shifts t where t.code = r.new_shift),
        'reason', r.reason, 'approver', (select ap.name from employees ap where ap.id = coalesce(r.decided_by, r.approver_id)))
       from requests r where r.employee_id = e.id and r.type = 'tukar_jadwal' and r.status in ('approved','pending')
        and d.day between r.date_from and r.date_to order by r.id desc limit 1)
  from d
  join sch on true
  join shifts s on s.code = sch.code and s.is_work and s.start_time is not null
  join employees e on e.id = sch.employee_id and e.active and not e.lp_pintu
  left join attendance a on a.employee_id = e.id and a.work_date = d.day
$$;
revoke execute on function day_rows_(timestamptz) from public, anon, authenticated;

-- Peringatan "belum datang" memakai day_rows_: keterangan TL sakit/izin tidak lagi dihitung belum datang.
drop function if exists late_today_(timestamptz);
create or replace function late_today_(p_now timestamptz default now())
returns table(emp_id uuid, name text, department text, zone text, shift_name text, start_time time, start_ts timestamptz,
              status text, req_id bigint, req_type text, last_txt text, reason text, note text, note_by text, note_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.emp_id, r.name, r.department, r.zone, r.shift_name, r.start_time, r.start_ts,
    case when r.cat in ('sesuai','terlambat') then 'hadir' when r.cat = 'dinas_luar' then 'dinas luar' when r.cat in ('cuti','sakit','izin') then r.cat
         when r.reason in ('sakit','izin') then 'ket_' || r.reason else 'belum datang' end,
    r.req_id, r.req_type, r.last_txt, r.reason, r.note, r.note_by, r.note_at
  from day_rows_(p_now) r where r.started
$$;
revoke execute on function late_today_(timestamptz) from public, anon, authenticated;

create or replace function sees_(p_viewer uuid, p_emp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from employees v where v.id = p_viewer and v.role in ('hr','store_manager'))
      or p_emp in (select team_ids(p_viewer)) or p_emp in (select subordinate_ids(p_viewer))
$$;
revoke execute on function sees_(uuid, uuid) from public, anon, authenticated;

create or replace function late_list(p_jam text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_me uuid := my_emp_id();
begin
  if v_me is null then raise exception 'Akun tidak dikenal'; end if;
  return (
    with vis as (select * from late_today_() l where (p_jam is null or to_char(l.start_time, 'HH24:MI') = p_jam) and sees_(v_me, l.emp_id))
    select jsonb_build_object(
      'now', now(), 'minutes', setting_int('late_alert_minutes', 15),
      'missing', coalesce((select jsonb_agg(jsonb_build_object('id', emp_id, 'name', name, 'bagian', bagian(department, zone), 'shift', shift_name,
          'start', to_char(start_time, 'HH24:MI'), 'late', floor(extract(epoch from now() - start_ts) / 60), 'req_id', req_id, 'req_type', req_type,
          'last', last_txt, 'reason', reason, 'note', note, 'note_by', note_by, 'note_at', note_at)
          order by start_time, name) from vis where status in ('belum datang','ket_sakit','ket_izin')), '[]'),
      'excluded', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'status', status) order by name) from vis where status in ('dinas luar','cuti','sakit','izin')), '[]'),
      'arrived', (select count(*) from vis where status = 'hadir'),
      'tl_scan', (select role not in ('hr','store_manager') from employees where id = v_me))
  );
end $$;
revoke execute on function late_list(text) from public, anon;
grant execute on function late_list(text) to authenticated;

-- TL/Manager/HR/SM memberi keterangan untuk karyawan yang belum scan masuk hari ini.
create or replace function tl_note_set(p_emp uuid, p_reason text, p_note text default null, p_card text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me employees; v_e employees; v_day date := local_today(); v_orig text; v_old tl_notes; v_req bigint; v_free boolean;
begin
  select * into v_me from employees where id = my_emp_id() and active;
  if v_me.id is null then raise exception 'Akun tidak dikenal'; end if;
  if p_reason not in ('sakit','izin','tanpa_ket','hapus') then raise exception 'Keterangan tidak dikenal'; end if;
  select * into v_e from employees where id = p_emp and active;
  if v_e.id is null then raise exception 'Karyawan tidak ditemukan'; end if;
  if p_emp = v_me.id or not sees_(v_me.id, p_emp) then raise exception 'Karyawan ini bukan anggota tim Anda'; end if;
  if exists (select 1 from attendance where employee_id = p_emp and work_date = v_day and check_in is not null) then
    raise exception '% sudah scan masuk hari ini', v_e.name; end if;
  select * into v_old from tl_notes where employee_id = p_emp and work_date = v_day;
  v_orig := coalesce(v_old.orig_shift, (select shift_code from schedules where employee_id = p_emp and work_date = v_day));
  if v_orig is null or not coalesce((select is_work from shifts where code = v_orig), false) then
    raise exception '% tidak terjadwal kerja hari ini', v_e.name; end if;
  v_free := v_me.role in ('hr','store_manager');
  if p_reason in ('sakit','izin') and not v_free then
    if p_card is null or (select id from emp_by_qr(p_card) limit 1) is distinct from v_me.id then
      raise exception 'ID card tidak cocok. Scan ID card milik Anda sendiri.'; end if;
  end if;
  -- keterangan lama diganti
  if v_old.request_id is not null then
    update requests set status = 'cancelled', note = coalesce(note || ' · ', '') || 'diganti keterangan baru' where id = v_old.request_id and status = 'approved';
  end if;
  update schedules set shift_code = v_orig, updated_at = now(), updated_by = v_me.id where employee_id = p_emp and work_date = v_day;
  delete from tl_notes where employee_id = p_emp and work_date = v_day;
  if p_reason in ('sakit','izin') then
    insert into requests(employee_id, type, date_from, date_to, reason, status, approver_id, decided_by, decided_at, decided_via, note, via_tl)
    values (p_emp, p_reason::req_type, v_day, v_day, 'Keterangan ' || role_label(v_me.role) || ': ' || coalesce(nullif(trim(p_note), ''), '-'),
            'approved', v_me.id, v_me.id, now(), case when v_free and p_card is null then 'jarak_jauh' else 'kartu' end, nullif(trim(p_note), ''), true)
    returning id into v_req;
    update schedules set shift_code = case p_reason when 'sakit' then 'SK' else 'I' end, updated_at = now(), updated_by = v_me.id
     where employee_id = p_emp and work_date = v_day;
  end if;
  if p_reason <> 'hapus' then
    insert into tl_notes(employee_id, work_date, reason, note, orig_shift, request_id, by_emp)
    values (p_emp, v_day, p_reason, nullif(trim(p_note), ''), v_orig, v_req, v_me.id);
  end if;
  perform audit('Keterangan karyawan belum datang', jsonb_build_object('karyawan', v_e.name, 'nik', v_e.nik, 'keterangan', p_reason, 'catatan', p_note));
  return jsonb_build_object('ok', true, 'reason', p_reason);
end $$;
revoke execute on function tl_note_set(uuid, text, text, text) from public, anon;
grant execute on function tl_note_set(uuid, text, text, text) to authenticated;

-- Karyawan akhirnya datang: keterangan sakit/izin dari TL dibatalkan, jadwal asal dikembalikan, telat dihitung ulang.
create or replace function attendance_tl_note_() returns trigger
language plpgsql security definer set search_path = public as $$
declare n tl_notes; s shifts; m int;
begin
  if new.check_in is null then return null; end if;
  select * into n from tl_notes where employee_id = new.employee_id and work_date = new.work_date;
  if n.employee_id is null or n.reason not in ('sakit','izin') then return null; end if;
  if n.request_id is not null then
    update requests set status = 'cancelled', note = coalesce(note || ' · ', '') || 'dibatalkan: karyawan datang' where id = n.request_id and status = 'approved';
  end if;
  update schedules set shift_code = n.orig_shift, updated_at = now() where employee_id = new.employee_id and work_date = new.work_date;
  select * into s from shifts where code = n.orig_shift;
  if s.start_time is not null then
    m := floor(extract(epoch from new.check_in - at_local(new.work_date, s.start_time)) / 60);
    update attendance set shift_code = n.orig_shift, late_minutes = case when m > setting_int('grace_minutes', 5) then m else 0 end
     where employee_id = new.employee_id and work_date = new.work_date;
  end if;
  update tl_notes set note = coalesce(note || ' · ', '') || 'akhirnya datang ' || to_char(new.check_in at time zone 'Asia/Jakarta', 'HH24.MI'), request_id = null
   where employee_id = new.employee_id and work_date = new.work_date;
  return null;
end $$;
drop trigger if exists attendance_tl_note on attendance;
create trigger attendance_tl_note after insert or update of check_in on attendance for each row execute function attendance_tl_note_();

-- Laporan ringkasan hari ini untuk halaman "Laporan hari ini".
create or replace function daily_summary_(p_viewer uuid, p_jam text, p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  with d as (select (p_now at time zone 'Asia/Jakarta')::date as dd),
  allr as (select * from day_rows_(p_now) r where sees_(p_viewer, r.emp_id)),
  r as (select * from allr where started and (p_jam is null or to_char(start_time, 'HH24:MI') = p_jam)),
  b as (select * from r where cat = 'belum'),
  sw as (select * from allr where swap is not null and (p_jam is null or to_char(start_time, 'HH24:MI') = p_jam
           or swap->>'from' like '%' || replace(p_jam, ':', '.') || '%' or swap->>'to' like '%' || replace(p_jam, ':', '.') || '%')),
  ex as (select sc.shift_code, count(*) c from d join schedules sc on sc.work_date = d.dd
           join employees e on e.id = sc.employee_id and e.active and not e.lp_pintu
          where sees_(p_viewer, e.id) and not exists (select 1 from tl_notes n where n.employee_id = e.id and n.work_date = d.dd)
            and sc.shift_code in (select code from shifts where not is_work) group by 1)
  select jsonb_build_object(
    'now', p_now, 'jam', p_jam,
    'shifts', coalesce((select jsonb_agg(jsonb_build_object('jam', j, 'name', nm, 'started', st) order by j) from
        (select to_char(start_time, 'HH24:MI') j, min(shift_name) nm, bool_or(started) st from allr group by 1) q), '[]'),
    'count', jsonb_build_object('terjadwal', (select count(*) from r where cat in ('sesuai','terlambat','belum')), 'sesuai', (select count(*) from r where cat = 'sesuai'),
        'terlambat', (select count(*) from r where cat = 'terlambat'), 'belum', (select count(*) from b),
        'tukar', (select count(*) from sw), 'tukar_menunggu', (select count(*) from sw where swap->>'status' = 'pending'),
        'sakit', (select count(*) from b where reason = 'sakit'), 'izin', (select count(*) from b where reason = 'izin'),
        'tanpa_ket', (select count(*) from b where reason = 'tanpa_ket'), 'belum_diisi', (select count(*) from b where reason is null),
        'dinas_luar', (select count(*) from r where cat = 'dinas_luar'),
        'cuti_sakit_izin', coalesce((select sum(c) from ex where shift_code in ('C','SK','I')), 0) + (select count(*) from r where cat in ('cuti','sakit','izin')),
        'libur', coalesce((select sum(c) from ex where shift_code not in ('C','SK','I')), 0)),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', emp_id, 'name', name, 'bagian', bagian, 'shift', shift_name, 'start', to_char(start_time, 'HH24:MI'),
        'cat', cat, 'late', late_min, 'in', to_char(check_in at time zone 'Asia/Jakarta', 'HH24.MI'),
        'telat_now', case when cat = 'belum' then floor(extract(epoch from p_now - start_ts) / 60) end,
        'reason', reason, 'note', note, 'note_by', note_by, 'note_at', to_char(note_at at time zone 'Asia/Jakarta', 'HH24.MI'),
        'req_id', req_id, 'req_type', req_type, 'last', last_txt, 'swap', swap,
        'notified', case when cat = 'belum' and reason is null then
            (select string_agg(x.name || ' ' || to_char(la.sent_at at time zone 'Asia/Jakarta', 'HH24.MI'), ', ')
               from late_alerts la join employees x on x.id = la.recipient
              where la.work_date = (select dd from d) and la.start_time = r.start_time and la.stage = 1
                and la.recipient in (select late_tl_for_(r.emp_id))) end)
        order by case cat when 'belum' then 0 when 'terlambat' then 1 else 2 end, coalesce(late_min, 0) desc, name) from r where cat in ('sesuai','terlambat','belum')), '[]'),
    'swaps', coalesce((select jsonb_agg(jsonb_build_object('id', emp_id, 'name', name, 'bagian', bagian, 'cat', cat,
        'in', to_char(check_in at time zone 'Asia/Jakarta', 'HH24.MI'), 'swap', swap) order by name) from sw), '[]'),
    'bagian', coalesce((select jsonb_agg(jsonb_build_object('bagian', bg, 'terjadwal', n, 'sesuai', s, 'terlambat', t, 'belum', bl, 'tukar', tk) order by bg) from
        (select bagian bg, count(*) n, count(*) filter (where cat = 'sesuai') s, count(*) filter (where cat = 'terlambat') t,
                count(*) filter (where cat = 'belum') bl, count(*) filter (where swap is not null) tk from r where cat in ('sesuai','terlambat','belum') group by 1) q), '[]'))
$$;
revoke execute on function daily_summary_(uuid, text, timestamptz) from public, anon, authenticated;

create or replace function daily_summary(p_jam text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_me uuid := my_emp_id();
begin
  if v_me is null then raise exception 'Akun tidak dikenal'; end if;
  if not exists (select 1 from employees where id = v_me and (role in ('hr','store_manager','manager','team_leader')))
     and not exists (select 1 from employees where supervisor_id = v_me) then raise exception 'Laporan ini untuk TL, Manager, HR, dan Store Manager'; end if;
  return daily_summary_(v_me, p_jam);
end $$;
revoke execute on function daily_summary(text) from public, anon;
grant execute on function daily_summary(text) to authenticated;

-- Notifikasi ringkasan 30 menit setelah setiap shift mulai (dijalankan pg_cron tiap 5 menit).
create or replace function daily_summary_check(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare v_day date := (p_now at time zone 'Asia/Jakarta')::date; j record; v record; s jsonb; c jsonb; n int := 0;
begin
  if setting_int('daily_summary_on', 1) <> 1 then return 0; end if;
  for j in select distinct start_time, min(shift_name) over (partition by start_time) nm from day_rows_(p_now)
            where p_now >= start_ts + interval '30 minutes' and p_now < start_ts + interval '150 minutes'
  loop
    for v in select e.id from employees e where e.active and not e.lp_pintu
              and (e.role in ('hr','store_manager','manager','team_leader') or exists (select 1 from employees x where x.supervisor_id = e.id))
              and exists (select 1 from push_subscriptions ps where ps.employee_id = e.id)
              and not exists (select 1 from late_alerts la where la.work_date = v_day and la.start_time = j.start_time and la.stage = 4 and la.recipient = e.id)
    loop
      s := daily_summary_(v.id, to_char(j.start_time, 'HH24:MI'), p_now); c := s->'count';
      if (c->>'terjadwal')::int > 0 then
        insert into late_alerts(work_date, start_time, stage, recipient, n) values (v_day, j.start_time, 4, v.id, (c->>'terjadwal')::int) on conflict do nothing;
        perform push_enqueue(v.id, 'ringkasan', '📋 Ringkasan Shift ' || j.nm || ' ' || to_char(j.start_time, 'HH24.MI'),
          (c->>'sesuai') || ' sesuai jadwal · ' || (c->>'terlambat') || ' terlambat · ' || (c->>'belum') || ' belum scan'
          || case when (c->>'tukar')::int > 0 then ' · ' || (c->>'tukar') || ' tukar shift'
               || case when (c->>'tukar_menunggu')::int > 0 then ' (' || (c->>'tukar_menunggu') || ' belum approval)' else '' end else '' end || '.',
          '#/laporan-hari-ini?jam=' || to_char(j.start_time, 'HH24:MI'));
        n := n + 1;
      end if;
    end loop;
  end loop;
  return n;
end $$;
revoke execute on function daily_summary_check(timestamptz) from public, anon, authenticated;

create or replace function push_enqueue(p_emp uuid, p_kind text, p_title text, p_body text, p_url text) returns void
language plpgsql security definer set search_path = public as $$
declare ok boolean := true; pr push_prefs;
begin
  if p_emp is null then return; end if;
  if not exists (select 1 from push_subscriptions where employee_id = p_emp) then return; end if;
  select * into pr from push_prefs where employee_id = p_emp;
  if pr.employee_id is not null then
    ok := case p_kind when 'approval' then pr.approval when 'keputusan' then pr.keputusan when 'jadwal_tl' then pr.jadwal_tl
                      when 'reset' then pr.reset when 'jadwal' then pr.jadwal when 'belum_datang' then pr.belum_datang
                      when 'ringkasan' then pr.ringkasan else true end;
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
    jadwal = coalesce((p->>'jadwal')::boolean, jadwal), belum_datang = coalesce((p->>'belum_datang')::boolean, belum_datang),
    ringkasan = coalesce((p->>'ringkasan')::boolean, ringkasan)
  where employee_id = v_me;
end $$;

create or replace function push_status(p_endpoint text default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'devices', (select count(*) from push_subscriptions where employee_id = my_emp_id()),
    'this_device', exists (select 1 from push_subscriptions where employee_id = my_emp_id() and endpoint = p_endpoint),
    'prefs', coalesce((select to_jsonb(p) - 'employee_id' from push_prefs p where employee_id = my_emp_id()),
      jsonb_build_object('approval', true, 'keputusan', true, 'jadwal_tl', true, 'reset', true, 'jadwal', false, 'belum_datang', true, 'ringkasan', true)))
$$;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'absensi-ringkasan';
  perform cron.schedule('absensi-ringkasan', '*/5 * * * *', 'select public.daily_summary_check()');
exception when others then raise notice 'pg_cron tidak tersedia: %', sqlerrm;
end $$;
