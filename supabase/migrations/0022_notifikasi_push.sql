-- Notifikasi push: langganan per HP, preferensi per karyawan, antrean kirim (dikirim Edge Function "kirim-push").
do $$ begin create extension if not exists pg_net with schema extensions; exception when others then raise notice 'pg_net tidak tersedia: %', sqlerrm; end $$;

create table if not exists push_subscriptions (
  id bigint generated always as identity primary key,
  employee_id uuid not null references employees(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null, auth text not null,
  ua text, created_at timestamptz not null default now(), last_ok timestamptz
);
create index if not exists push_sub_emp_idx on push_subscriptions(employee_id);

create table if not exists push_prefs (
  employee_id uuid primary key references employees(id) on delete cascade,
  approval boolean not null default true, keputusan boolean not null default true,
  jadwal_tl boolean not null default true, reset boolean not null default true, jadwal boolean not null default false
);

create table if not exists push_outbox (
  id bigint generated always as identity primary key,
  employee_id uuid not null references employees(id) on delete cascade,
  kind text not null, title text not null, body text not null, url text not null default '#/',
  created_at timestamptz not null default now(), claimed_at timestamptz, sent_at timestamptz, tries int not null default 0, error text
);
create index if not exists push_outbox_todo_idx on push_outbox(id) where sent_at is null;

alter table push_subscriptions enable row level security;
alter table push_prefs enable row level security;
alter table push_outbox enable row level security;
revoke all on push_subscriptions, push_prefs, push_outbox from anon, authenticated;

-- ===== RPC untuk aplikasi =====
create or replace function push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_ua text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_me uuid := my_emp_id();
begin
  if v_me is null then raise exception 'Akun tidak dikenal'; end if;
  insert into push_subscriptions(employee_id, endpoint, p256dh, auth, ua) values (v_me, p_endpoint, p_p256dh, p_auth, left(p_ua, 200))
  on conflict (endpoint) do update set employee_id = excluded.employee_id, p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua;
  insert into push_prefs(employee_id) values (v_me) on conflict do nothing;
end $$;
grant execute on function push_subscribe(text, text, text, text) to authenticated;

create or replace function push_unsubscribe(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from push_subscriptions where endpoint = p_endpoint and employee_id = my_emp_id();
$$;
grant execute on function push_unsubscribe(text) to authenticated;

create or replace function push_status(p_endpoint text default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'devices', (select count(*) from push_subscriptions where employee_id = my_emp_id()),
    'this_device', exists (select 1 from push_subscriptions where employee_id = my_emp_id() and endpoint = p_endpoint),
    'prefs', coalesce((select to_jsonb(p) - 'employee_id' from push_prefs p where employee_id = my_emp_id()),
      jsonb_build_object('approval', true, 'keputusan', true, 'jadwal_tl', true, 'reset', true, 'jadwal', false)))
$$;
grant execute on function push_status(text) to authenticated;

create or replace function push_set_prefs(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_me uuid := my_emp_id();
begin
  insert into push_prefs(employee_id) values (v_me) on conflict do nothing;
  update push_prefs set
    approval = coalesce((p->>'approval')::boolean, approval), keputusan = coalesce((p->>'keputusan')::boolean, keputusan),
    jadwal_tl = coalesce((p->>'jadwal_tl')::boolean, jadwal_tl), reset = coalesce((p->>'reset')::boolean, reset),
    jadwal = coalesce((p->>'jadwal')::boolean, jadwal)
  where employee_id = v_me;
end $$;
grant execute on function push_set_prefs(jsonb) to authenticated;

-- ===== Antrean =====
create or replace function push_enqueue(p_emp uuid, p_kind text, p_title text, p_body text, p_url text) returns void
language plpgsql security definer set search_path = public as $$
declare ok boolean := true; pr push_prefs;
begin
  if p_emp is null then return; end if;
  if not exists (select 1 from push_subscriptions where employee_id = p_emp) then return; end if;
  select * into pr from push_prefs where employee_id = p_emp;
  if pr.employee_id is not null then
    ok := case p_kind when 'approval' then pr.approval when 'keputusan' then pr.keputusan when 'jadwal_tl' then pr.jadwal_tl
                      when 'reset' then pr.reset when 'jadwal' then pr.jadwal else true end;
  elsif p_kind = 'jadwal' then ok := false;
  end if;
  if ok then insert into push_outbox(employee_id, kind, title, body, url) values (p_emp, p_kind, p_title, p_body, p_url); end if;
end $$;
revoke execute on function push_enqueue(uuid, text, text, text, text) from public, anon, authenticated;

create or replace function push_test() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from push_subscriptions where employee_id = my_emp_id()) then raise exception 'HP ini belum terdaftar untuk notifikasi'; end if;
  insert into push_outbox(employee_id, kind, title, body, url)
  values (my_emp_id(), 'uji', '🔔 Notifikasi uji', 'Notifikasi Absensi sudah aktif di HP ini.', '#/');
end $$;
grant execute on function push_test() to authenticated;

-- Dipakai Edge Function (service role): ambil antrean dan tandai hasil.
create or replace function push_claim(p_limit int default 50) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  with c as (
    select id from push_outbox
     where sent_at is null and tries < 3 and (claimed_at is null or claimed_at < now() - interval '2 minutes')
       and created_at > now() - interval '1 day'
     order by id limit p_limit for update skip locked
  ), u as (update push_outbox o set claimed_at = now(), tries = tries + 1 from c where o.id = c.id returning o.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'title', u.title, 'body', u.body, 'url', u.url, 'kind', u.kind,
      'subs', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]')
               from push_subscriptions s where s.employee_id = u.employee_id))), '[]') into v from u;
  return v;
end $$;
revoke execute on function push_claim(int) from public, anon, authenticated;
grant execute on function push_claim(int) to service_role;

create or replace function push_done(p_id bigint, p_ok boolean, p_error text default null, p_gone bigint[] default '{}', p_ok_subs bigint[] default '{}') returns void
language plpgsql security definer set search_path = public as $$
begin
  update push_outbox set sent_at = case when p_ok then now() end, error = p_error where id = p_id;
  delete from push_subscriptions where id = any(p_gone);
  update push_subscriptions set last_ok = now() where id = any(p_ok_subs);
end $$;
revoke execute on function push_done(bigint, boolean, text, bigint[], bigint[]) from public, anon, authenticated;
grant execute on function push_done(bigint, boolean, text, bigint[], bigint[]) to service_role;

-- Ping Edge Function setiap ada antrean baru (sekali per statement).
create or replace function push_ping() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    perform net.http_post(url := 'https://yxflpclvhoxjimeftmmr.supabase.co/functions/v1/kirim-push',
      body := '{}'::jsonb, headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 10000);
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists push_outbox_ping on push_outbox;
create trigger push_outbox_ping after insert on push_outbox for each statement execute function push_ping();

-- ===== Kejadian =====
create or replace function tgl_id_(d date) returns text language sql immutable as $$
  select extract(day from d)::int || ' ' || (array['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'])[extract(month from d)::int]
$$;

create or replace function req_label_(t text) returns text language sql immutable as $$
  select case t when 'tukar_jadwal' then 'Tukar jadwal' when 'cuti' then 'Cuti' when 'sakit' then 'Sakit' when 'izin' then 'Izin'
    when 'koreksi_absen' then 'Koreksi absen' when 'lembur' then 'Lembur' when 'pakai_hp' then 'Izin pakai HP'
    when 'dinas_luar' then 'Dinas luar' else t end
$$;

create or replace function push_on_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text; v_when text; v_to uuid; v_dec text;
begin
  begin
    select name into v_name from employees where id = new.employee_id;
    v_when := tgl_id_(new.date_from) || case when new.date_to is not null and new.date_to <> new.date_from then '–' || tgl_id_(new.date_to) else '' end
              || case when new.corr_in is not null and new.corr_out is not null then ' ' || to_char(new.corr_in, 'HH24.MI') || '–' || to_char(new.corr_out, 'HH24.MI') else '' end;
    if tg_op = 'INSERT' and new.status = 'pending' then
      v_to := coalesce(new.approver_id, (select supervisor_id from employees where id = new.employee_id));
      perform push_enqueue(v_to, 'approval', '🔔 Pengajuan baru: ' || req_label_(new.type::text), v_name || ' · ' || v_when || '. Ketuk untuk memutuskan.', '#/approval/' || new.id);
      if new.approver_id is not null and approver_unavailable(new) then
        perform push_enqueue(final_approver_id(new), 'approval', '🔔 Pengajuan baru: ' || req_label_(new.type::text),
          v_name || ' · ' || v_when || ' (atasan langsung sedang tidak masuk).', '#/approval/' || new.id);
      end if;
    elsif tg_op = 'UPDATE' then
      if old.delegate_id is null and new.delegate_id is not null and new.status = 'pending' then
        perform push_enqueue(final_approver_id(new), 'approval', '🔔 Menunggu persetujuan akhir: ' || req_label_(new.type::text),
          v_name || ' · ' || v_when || ' · sudah disetujui wakil TL.', '#/approval/' || new.id);
      elsif old.status = 'pending' and new.status in ('approved', 'rejected') then
        select name into v_dec from employees where id = new.decided_by;
        perform push_enqueue(new.employee_id, 'keputusan',
          case when new.status = 'approved' then '✅ ' || req_label_(new.type::text) || ' disetujui' else '❌ ' || req_label_(new.type::text) || ' ditolak' end,
          coalesce('Oleh ' || v_dec || ' · ', '') || v_when || coalesce(' · ' || nullif(new.note, ''), ''), '#/pengajuan/' || new.id);
      end if;
    end if;
  exception when others then null;  -- notifikasi tidak boleh menggagalkan pengajuan
  end;
  return null;
end $$;
drop trigger if exists push_request on requests;
create trigger push_request after insert or update on requests for each row execute function push_on_request();

create or replace function push_on_tl_schedule() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_code text := 'JTL-' || lpad(new.id::text, 4, '0'); v_m text := to_char(new.month, 'MM-YYYY'); e uuid;
begin
  begin
    if tg_op = 'UPDATE' and old.status = new.status then return null; end if;
    if new.status = 'menunggu_atasan' then
      perform push_enqueue(new.sup_id, 'jadwal_tl', '📅 Jadwal TL menunggu persetujuan', v_code || ' · bulan ' || v_m || ' · diajukan ' || (select name from employees where id = new.submitted_by), '#/jadwal-tl/' || new.id);
    elsif new.status = 'menunggu_sm' then
      for e in select id from employees where role = 'store_manager' and active loop
        perform push_enqueue(e, 'jadwal_tl', '📅 Jadwal TL menunggu persetujuan SM', v_code || ' · bulan ' || v_m, '#/jadwal-tl/' || new.id);
      end loop;
    elsif new.status in ('disetujui', 'ditolak') then
      perform push_enqueue(new.submitted_by, 'keputusan', case when new.status = 'disetujui' then '✅ Jadwal TL disetujui & berlaku' else '❌ Jadwal TL ditolak' end,
        v_code || ' · bulan ' || v_m || coalesce(' · ' || nullif(new.rejected_note, ''), ''), '#/jadwal-tl/' || new.id);
    end if;
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists push_tl_schedule on tl_schedule_requests;
create trigger push_tl_schedule after insert or update on tl_schedule_requests for each row execute function push_on_tl_schedule();

create or replace function push_on_pw_reset() returns trigger
language plpgsql security definer set search_path = public as $$
declare e employees; t employees;
begin
  begin
    select * into e from employees where id = new.employee_id;
    for t in select * from employees x where x.active and x.id <> e.id and (x.id = e.supervisor_id or x.role in ('hr', 'store_manager')) loop
      perform push_enqueue(t.id, 'reset', '🔑 Permintaan reset kata sandi', e.name || ' · ' || coalesce(bagian(e.department, e.zone), '') || '. Perlu scan ID card karyawan.', '#/reset/' || new.id);
    end loop;
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists push_pw_reset on pw_reset_requests;
create trigger push_pw_reset after insert on pw_reset_requests for each row execute function push_on_pw_reset();

create or replace function push_on_schedule_live() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    perform push_enqueue(new.employee_id, 'jadwal', '📅 Jadwal ' || to_char(new.month, 'MM-YYYY') || ' sudah berlaku', 'Ketuk untuk melihat jadwal Anda.', '#/jadwal');
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists push_schedule_live on schedule_live;
create trigger push_schedule_live after insert or update on schedule_live for each row execute function push_on_schedule_live();
