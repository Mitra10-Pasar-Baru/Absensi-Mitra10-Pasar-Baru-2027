-- 0018: Jadwal Team Leader lewat pengajuan kelompok (permintaan Erik, 10 Des 2026).
-- * Kelompok TL = TL aktif dengan atasan langsung yang sama.
-- * TL mana pun di kelompok boleh mengajukan jadwal semua TL di kelompoknya (tanpa penunjukan).
-- * Alur: menunggu_atasan -> menunggu_sm -> disetujui (jadwal diterapkan & langsung terlihat).
--   Bila atasan langsungnya Store Manager, langsung menunggu_sm. Ditolak wajib dengan catatan.
-- * Pengajuan mengikuti jendela upload; pengajuan ulang setelah ditolak tetap boleh walau jendela tutup.
-- * Baris TL dikeluarkan dari template/upload "Jadwal tim" milik TL.
-- Aman dijalankan ulang.

create table if not exists tl_schedule_requests (
  id           bigint generated always as identity primary key,
  month        date not null check (extract(day from month) = 1),
  sup_id       uuid not null references employees(id),
  submitted_by uuid not null references employees(id),
  submitted_at timestamptz not null default now(),
  note         text,
  rows         jsonb not null,
  status       text not null default 'menunggu_atasan'
               check (status in ('menunggu_atasan','menunggu_sm','disetujui','ditolak','ditarik')),
  mgr_by uuid references employees(id), mgr_at timestamptz, mgr_note text,
  sm_by  uuid references employees(id), sm_at  timestamptz, sm_note  text,
  rejected_by uuid references employees(id), rejected_at timestamptz, rejected_note text
);
create index if not exists tl_req_group_idx on tl_schedule_requests(sup_id, month, submitted_at desc);
alter table tl_schedule_requests enable row level security;
revoke all on tl_schedule_requests from anon, authenticated;

-- Template/upload Jadwal tim milik TL tidak lagi memuat TL (jadwal TL lewat pengajuan kelompok).
create or replace function upload_scope_ids(p_me uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select e.id from employees e, employees me
   where me.id = p_me and me.active and e.active and not e.lp_pintu
     and (me.role in ('manager','hr','store_manager')
          or (me.role = 'team_leader' and e.role <> 'team_leader' and (
                (bagian(e.department, e.zone) <> 'Sales · MOBILE' and bagian(e.department, e.zone) = bagian(me.department, me.zone))
             or (bagian(e.department, e.zone) = 'Sales · MOBILE' and e.supervisor_id = me.id))))
$$;

create or replace function tl_group_ids(p_sup uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from employees where supervisor_id = p_sup and role = 'team_leader' and active and not lp_pintu
$$;
revoke execute on function tl_group_ids(uuid) from public, anon;

-- Ringkasan satu pengajuan untuk ditampilkan.
create or replace function tl_req_json(r tl_schedule_requests) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', r.id, 'code', 'JTL-' || lpad(r.id::text, 4, '0'), 'month', r.month, 'status', r.status, 'note', r.note,
    'sup', (select jsonb_build_object('id', s.id, 'name', s.name, 'role_label', role_label(s.role)) from employees s where s.id = r.sup_id),
    'sup_is_sm', (select role = 'store_manager' from employees where id = r.sup_id),
    'submitted_by', (select name from employees where id = r.submitted_by), 'submitted_at', r.submitted_at,
    'mgr_by', (select name from employees where id = r.mgr_by), 'mgr_at', r.mgr_at, 'mgr_note', r.mgr_note,
    'sm_by', (select name from employees where id = r.sm_by), 'sm_at', r.sm_at, 'sm_note', r.sm_note,
    'rejected_by', (select name from employees where id = r.rejected_by), 'rejected_at', r.rejected_at, 'rejected_note', r.rejected_note,
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('nik', x->>'nik', 'days', x->'days',
               'name', e.name, 'department', bagian(e.department, e.zone), 'role_label', role_label(e.role), 'id', e.id) order by e.name), '[]')
             from jsonb_array_elements(r.rows) x left join employees e on e.nik = x->>'nik'))
$$;
revoke execute on function tl_req_json(tl_schedule_requests) from public, anon;

-- Info kelompok TL untuk TL yang sedang login.
create or replace function tl_group_info() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_me employees; v_info jsonb;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  if v_me.id is null or v_me.role <> 'team_leader' then raise exception 'Hanya untuk Team Leader'; end if;
  if v_me.supervisor_id is null then raise exception 'Anda belum punya atasan langsung di sistem. Hubungi HR.'; end if;
  v_info := schedule_upload_info();
  return jsonb_build_object(
    'window', v_info - 'employees',
    'sup', (select jsonb_build_object('id', s.id, 'name', s.name, 'role_label', role_label(s.role)) from employees s where s.id = v_me.supervisor_id),
    'sm', (select name from employees where role = 'store_manager' and active order by name limit 1),
    'tls', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'nik', e.nik, 'name', e.name, 'department', bagian(e.department, e.zone),
              'role_label', role_label(e.role)) order by e.name), '[]') from employees e where e.id in (select tl_group_ids(v_me.supervisor_id))),
    'requests', (select coalesce(jsonb_agg(tl_req_json(r) order by r.submitted_at desc), '[]') from (
                   select * from tl_schedule_requests where sup_id = v_me.supervisor_id order by submitted_at desc limit 6) r)
  );
end $$;
grant execute on function tl_group_info() to authenticated;

create or replace function tl_schedule_submit(p_month date, p_rows jsonb, p_note text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_me employees; v_info jsonb; v_last tl_schedule_requests; r jsonb; k text; v text; v_d date; v_id bigint; v_status text;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  if v_me.id is null or v_me.role <> 'team_leader' then raise exception 'Hanya Team Leader yang bisa mengajukan jadwal TL'; end if;
  if v_me.supervisor_id is null then raise exception 'Anda belum punya atasan langsung di sistem. Hubungi HR.'; end if;
  p_month := date_trunc('month', p_month)::date;
  v_info := schedule_upload_info();
  select * into v_last from tl_schedule_requests where sup_id = v_me.supervisor_id and month = p_month order by submitted_at desc limit 1;
  if not ((v_info->>'open')::boolean and (v_info->'months') ? p_month::text) and coalesce(v_last.status, '') <> 'ditolak' then
    raise exception 'Pengajuan jadwal TL % sedang ditutup. Dibuka % s/d %', to_char(p_month, 'MM-YYYY'), v_info->>'opens', v_info->>'closes';
  end if;
  if v_last.status = 'disetujui' then raise exception 'Jadwal TL bulan ini sudah disetujui. Perubahan lewat pengajuan tukar jadwal.'; end if;
  if jsonb_array_length(coalesce(p_rows, '[]')) = 0 then raise exception 'Belum ada baris jadwal'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    if not exists (select 1 from employees where nik = trim(r->>'nik') and id in (select tl_group_ids(v_me.supervisor_id))) then
      raise exception 'NIK % bukan Team Leader di kelompok Anda', r->>'nik';
    end if;
    for k, v in select * from jsonb_each_text(coalesce(r->'days', '{}')) loop
      v := upper(trim(v)); continue when v = '';
      v_d := k::date;
      if date_trunc('month', v_d)::date <> p_month then raise exception 'Tanggal % di luar bulan pengajuan', k; end if;
      if not exists (select 1 from shifts where code = v) then raise exception 'Kode shift % tidak dikenal', v; end if;
    end loop;
  end loop;
  update tl_schedule_requests set status = 'ditarik'
   where sup_id = v_me.supervisor_id and month = p_month and status in ('menunggu_atasan','menunggu_sm');
  v_status := case when (select role from employees where id = v_me.supervisor_id) = 'store_manager' then 'menunggu_sm' else 'menunggu_atasan' end;
  insert into tl_schedule_requests(month, sup_id, submitted_by, note, rows, status)
  values (p_month, v_me.supervisor_id, v_me.id, nullif(trim(p_note), ''), p_rows, v_status) returning id into v_id;
  perform audit('Mengajukan jadwal TL', jsonb_build_object('kode', 'JTL-' || lpad(v_id::text, 4, '0'), 'bulan', to_char(p_month, 'YYYY-MM'),
    'jumlah_tl', jsonb_array_length(p_rows)));
  return v_id;
end $$;
grant execute on function tl_schedule_submit(date, jsonb, text) to authenticated;

create or replace function tl_schedule_withdraw(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare v_me employees; v_r tl_schedule_requests;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  select * into v_r from tl_schedule_requests where id = p_id for update;
  if v_r.id is null or v_me.id not in (select tl_group_ids(v_r.sup_id)) then raise exception 'Pengajuan tidak ditemukan'; end if;
  if v_r.status not in ('menunggu_atasan','menunggu_sm') then raise exception 'Pengajuan ini sudah diputuskan'; end if;
  update tl_schedule_requests set status = 'ditarik' where id = p_id;
  perform audit('Menarik pengajuan jadwal TL', jsonb_build_object('kode', 'JTL-' || lpad(p_id::text, 4, '0')));
end $$;
grant execute on function tl_schedule_withdraw(bigint) to authenticated;

-- Pengajuan yang menunggu keputusan saya (atasan langsung / Store Manager).
create or replace function tl_schedule_pending() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_me employees;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  if v_me.id is null then return '[]'; end if;
  return coalesce((select jsonb_agg(tl_req_json(r) order by r.submitted_at) from tl_schedule_requests r
    where (r.status = 'menunggu_atasan' and r.sup_id = v_me.id)
       or (r.status = 'menunggu_sm' and v_me.role = 'store_manager')), '[]');
end $$;
grant execute on function tl_schedule_pending() to authenticated;

create or replace function tl_schedule_get(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_me employees; v_r tl_schedule_requests;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  select * into v_r from tl_schedule_requests where id = p_id;
  if v_r.id is null or not (v_me.role in ('store_manager','hr') or v_r.sup_id = v_me.id or v_me.id in (select tl_group_ids(v_r.sup_id))) then
    raise exception 'Pengajuan tidak ditemukan';
  end if;
  return tl_req_json(v_r) || jsonb_build_object(
    'can_decide', (v_r.status = 'menunggu_atasan' and v_r.sup_id = v_me.id) or (v_r.status = 'menunggu_sm' and v_me.role = 'store_manager'),
    'step', v_r.status);
end $$;
grant execute on function tl_schedule_get(bigint) to authenticated;

create or replace function tl_schedule_decide(p_id bigint, p_ok boolean, p_note text default null) returns text
language plpgsql security definer set search_path = public as $$
declare v_me employees; v_r tl_schedule_requests; r jsonb; k text; v text; v_d date; e_id uuid; d date := local_today(); v_final boolean := false;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  select * into v_r from tl_schedule_requests where id = p_id for update;
  if v_r.id is null then raise exception 'Pengajuan tidak ditemukan'; end if;
  if not ((v_r.status = 'menunggu_atasan' and v_r.sup_id = v_me.id) or (v_r.status = 'menunggu_sm' and v_me.role = 'store_manager')) then
    raise exception 'Pengajuan ini tidak sedang menunggu keputusan Anda';
  end if;
  if not p_ok then
    if nullif(trim(p_note), '') is null then raise exception 'Isi catatan alasan penolakan'; end if;
    update tl_schedule_requests set status = 'ditolak', rejected_by = v_me.id, rejected_at = now(), rejected_note = trim(p_note) where id = p_id;
    perform audit('Menolak jadwal TL', jsonb_build_object('kode', 'JTL-' || lpad(p_id::text, 4, '0'), 'catatan', trim(p_note)));
    return 'ditolak';
  end if;
  if v_r.status = 'menunggu_atasan' then
    update tl_schedule_requests set mgr_by = v_me.id, mgr_at = now(), mgr_note = nullif(trim(p_note), '') where id = p_id;
    if v_me.role = 'store_manager' then v_final := true;
    else
      update tl_schedule_requests set status = 'menunggu_sm' where id = p_id;
      perform audit('Menyetujui jadwal TL (atasan)', jsonb_build_object('kode', 'JTL-' || lpad(p_id::text, 4, '0')));
      return 'menunggu_sm';
    end if;
  else
    v_final := true;
  end if;
  if v_final then
    update tl_schedule_requests set status = 'disetujui', sm_by = v_me.id, sm_at = now(), sm_note = nullif(trim(p_note), '') where id = p_id;
    for r in select * from jsonb_array_elements(v_r.rows) loop
      select id into e_id from employees where nik = trim(r->>'nik');
      continue when e_id is null;
      for k, v in select * from jsonb_each_text(coalesce(r->'days', '{}')) loop
        v := upper(trim(v)); continue when v = '';
        v_d := k::date; continue when v_d < d;
        insert into schedules(employee_id, work_date, shift_code, updated_by) values (e_id, v_d, v, v_me.id)
        on conflict (employee_id, work_date) do update set shift_code = excluded.shift_code, updated_at = now(), updated_by = v_me.id
        where schedules.shift_code is distinct from excluded.shift_code;
      end loop;
      insert into schedule_live(employee_id, month, by_emp) values (e_id, v_r.month, v_me.id)
      on conflict (employee_id, month) do update set at = now(), by_emp = v_me.id;
    end loop;
    perform audit('Menyetujui & memberlakukan jadwal TL', jsonb_build_object('kode', 'JTL-' || lpad(p_id::text, 4, '0'),
      'bulan', to_char(v_r.month, 'YYYY-MM'), 'jumlah_tl', jsonb_array_length(v_r.rows)));
  end if;
  return 'disetujui';
end $$;
grant execute on function tl_schedule_decide(bigint, boolean, text) to authenticated;
