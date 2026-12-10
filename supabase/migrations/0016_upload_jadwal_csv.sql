-- 0016: Upload jadwal lewat CSV (permintaan Erik, 10 Des 2026).
-- * Team Leader mengisi jadwal SEMUA karyawan di zonanya (bagian(): Sales per zona, bagian lain per
--   bagian). Manager/HR/Store Manager boleh semua karyawan.
-- * Jadwal hasil upload LANGSUNG BERLAKU: karyawan yang diupload langsung bisa melihat jadwal bulan
--   itu walau bulan belum "diterbitkan" (tabel schedule_live).
-- * Upload hanya dibuka H-3 s/d H+3 dari tanggal 1 (untuk semua peran). Untuk uji coba, SM/HR/Manager
--   bisa membukanya sementara sampai tanggal tertentu (settings.schedule_upload_trial_until).
-- * Tanggal yang sudah lewat tidak diubah (absen yang sudah tercatat tidak bergeser).
-- Aman dijalankan ulang.

create table if not exists schedule_live (
  employee_id uuid not null references employees(id) on delete cascade,
  month       date not null check (extract(day from month) = 1),
  at          timestamptz not null default now(),
  by_emp      uuid references employees(id) on delete set null,
  primary key (employee_id, month)
);
alter table schedule_live enable row level security;
drop policy if exists schedule_live_read on schedule_live;
create policy schedule_live_read on schedule_live for select to authenticated
  using (employee_id in (select visible_emp_ids()));
grant select on schedule_live to authenticated;

drop policy if exists schedules_read on schedules;
create policy schedules_read on schedules for select to authenticated using (
  employee_id in (select visible_emp_ids())
  and (is_admin()
       or employee_id in (select team_ids(my_emp_id()))
       or exists (select 1 from schedule_months m
                   where m.month = date_trunc('month', work_date)::date and m.status = 'published')
       or exists (select 1 from schedule_live l
                   where l.employee_id = schedules.employee_id and l.month = date_trunc('month', work_date)::date))
);

insert into settings(key, value, label)
values ('schedule_upload_trial_until', '', 'Uji coba upload jadwal dibuka sampai (YYYY-MM-DD)')
on conflict (key) do nothing;

-- Karyawan yang boleh diupload oleh p_me.
create or replace function upload_scope_ids(p_me uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select e.id from employees e, employees me
   where me.id = p_me and me.active and e.active and not e.lp_pintu
     and (me.role in ('manager','hr','store_manager')
          or (me.role = 'team_leader' and bagian(e.department, e.zone) = bagian(me.department, me.zone)))
$$;
revoke execute on function upload_scope_ids(uuid) from public, anon;
grant execute on function upload_scope_ids(uuid) to authenticated;

-- Status jendela upload. Bulan sasaran = bulan yang tanggal 1-nya paling dekat dengan hari ini.
create or replace function schedule_upload_info() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_me employees; d date := local_today(); v_next date := (date_trunc('month', local_today()) + interval '1 month')::date;
  v_cur date := date_trunc('month', local_today())::date; v_target date; v_open date; v_close date;
  v_trial date; v_trial_on boolean; v_in boolean;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  if v_me.id is null or v_me.role not in ('team_leader','manager','hr','store_manager') then
    raise exception 'Upload jadwal hanya untuk Team Leader, Manager, HR, dan Store Manager';
  end if;
  v_target := case when d - v_cur <= 3 then v_cur else v_next end;
  v_open := v_target - 3; v_close := v_target + 3;
  begin v_trial := nullif(trim((select value from settings where key = 'schedule_upload_trial_until')), '')::date;
  exception when others then v_trial := null; end;
  v_trial_on := v_trial is not null and d <= v_trial;
  v_in := d between v_open and v_close;
  return jsonb_build_object(
    'today', d, 'month', v_target, 'opens', v_open, 'closes', v_close,
    'open', v_in or v_trial_on, 'in_window', v_in, 'trial_until', v_trial, 'trial', v_trial_on,
    'months', case when v_trial_on and not v_in then jsonb_build_array(v_cur, v_next) else jsonb_build_array(v_target) end,
    'scope', bagian(v_me.department, v_me.zone), 'can_trial', v_me.role in ('manager','hr','store_manager'),
    'employees', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'nik', e.nik, 'name', e.name,
                     'department', bagian(e.department, e.zone), 'role_label', role_label(e.role)) order by bagian(e.department, e.zone), e.name)
                   from employees e where e.id in (select upload_scope_ids(v_me.id))), '[]'),
    'shifts', (select jsonb_agg(code order by code) from shifts)
  );
end $$;
grant execute on function schedule_upload_info() to authenticated;

-- Simpan hasil upload. p_rows: [{"nik":"...","days":{"2027-01-01":"P", ...}}]; sel kosong = tidak diubah.
create or replace function schedule_upload(p_month date, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_info jsonb := schedule_upload_info(); v_me uuid := my_emp_id(); d date := local_today();
  r jsonb; k text; v text; v_emp employees; v_date date; v_errors jsonb := '[]'; v_ok int := 0; v_cells int := 0; v_past int := 0; v_bad boolean;
begin
  p_month := date_trunc('month', p_month)::date;
  if not (v_info->>'open')::boolean then raise exception 'Upload jadwal sedang ditutup. Dibuka % s/d %', v_info->>'opens', v_info->>'closes'; end if;
  if not (v_info->'months') ? p_month::text then raise exception 'Bulan % tidak sedang dibuka untuk upload', to_char(p_month, 'MM-YYYY'); end if;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    select * into v_emp from employees where nik = trim(r->>'nik');
    if v_emp.id is null or v_emp.id not in (select upload_scope_ids(v_me)) then
      v_errors := v_errors || jsonb_build_object('nik', r->>'nik', 'error', 'NIK tidak ada atau di luar zona Anda'); continue;
    end if;
    v_bad := false;
    for k, v in select * from jsonb_each_text(coalesce(r->'days', '{}')) loop
      v := upper(trim(v));
      continue when v = '';
      begin v_date := k::date; exception when others then v_bad := true; exit; end;
      if date_trunc('month', v_date)::date <> p_month or not exists (select 1 from shifts where code = v) then v_bad := true; exit; end if;
    end loop;
    if v_bad then v_errors := v_errors || jsonb_build_object('nik', v_emp.nik, 'error', 'Ada tanggal atau kode shift yang tidak valid'); continue; end if;
    for k, v in select * from jsonb_each_text(coalesce(r->'days', '{}')) loop
      v := upper(trim(v)); continue when v = '';
      v_date := k::date;
      if v_date < d then v_past := v_past + 1; continue; end if;
      insert into schedules(employee_id, work_date, shift_code, updated_by) values (v_emp.id, v_date, v, v_me)
      on conflict (employee_id, work_date) do update set shift_code = excluded.shift_code, updated_at = now(), updated_by = v_me
      where schedules.shift_code is distinct from excluded.shift_code;
      v_cells := v_cells + 1;
    end loop;
    insert into schedule_live(employee_id, month, by_emp) values (v_emp.id, p_month, v_me)
    on conflict (employee_id, month) do update set at = now(), by_emp = v_me;
    v_ok := v_ok + 1;
  end loop;
  perform audit('Upload jadwal CSV', jsonb_build_object('bulan', to_char(p_month, 'YYYY-MM'), 'karyawan', v_ok,
    'sel', v_cells, 'tanggal_lewat_dilewati', v_past, 'ditolak', jsonb_array_length(v_errors), 'uji_coba', (v_info->>'trial')::boolean));
  return jsonb_build_object('saved', v_ok, 'cells', v_cells, 'skipped_past', v_past, 'errors', v_errors);
end $$;
grant execute on function schedule_upload(date, jsonb) to authenticated;
