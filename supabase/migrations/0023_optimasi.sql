-- Optimasi sebelum trial: perawatan otomatis, snapshot hemat kuota, keamanan RPC, index.

-- 1) Snapshot tablet LP hanya dikirim penuh bila ada perubahan (hemat kuota data & jembatan Google).
create or replace function lp_snapshot_v(p_etag text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s jsonb := lp_snapshot(); v text;
begin
  v := md5((s - 'now')::text);
  if p_etag is not null and p_etag = v then
    return jsonb_build_object('same', true, 'now', s->'now', 'etag', v);
  end if;
  return s || jsonb_build_object('etag', v);
end $$;
revoke execute on function lp_snapshot_v(text) from public, anon;
grant execute on function lp_snapshot_v(text) to authenticated;

-- 2) Perawatan harian: foto scan > 60 hari dihapus (jam absen tetap), antrean notifikasi > 7 hari dibuang.
create or replace function maintenance_daily() returns jsonb
language plpgsql security definer set search_path = public as $$
declare n_foto int; n_push int;
begin
  update scan_log set photo = null where photo is not null and scanned_at < now() - interval '60 days';
  get diagnostics n_foto = row_count;
  delete from push_outbox where created_at < now() - interval '7 days';
  get diagnostics n_push = row_count;
  return jsonb_build_object('foto_dihapus', n_foto, 'notif_dibuang', n_push);
end $$;
revoke execute on function maintenance_daily() from public, anon, authenticated;

do $$ begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'absensi-perawatan-harian';
  perform cron.schedule('absensi-perawatan-harian', '15 19 * * *', 'select public.maintenance_daily()'); -- 02.15 WIB
exception when others then raise notice 'pg_cron tidak tersedia: %', sqlerrm;
end $$;

-- 3) Fungsi trigger tidak boleh dipanggil lewat API.
revoke execute on function push_on_request(), push_on_tl_schedule(), push_on_pw_reset(), push_on_schedule_live(), push_ping()
  from public, anon, authenticated;

-- 4) Fungsi yang butuh login: tutup untuk pengunjung tanpa login (anon).
do $$
declare f text;
begin
  foreach f in array array[
    'check_my_card(text)', 'decide_request(bigint, boolean, text, text, text)',
    'hr_activation_slips(uuid[])', 'hr_issue_activation_bulk(uuid[])',
    'push_set_prefs(jsonb)', 'push_status(text)', 'push_subscribe(text, text, text, text)', 'push_test()', 'push_unsubscribe(text)',
    'pw_reset_pending()', 'pw_reset_reject(bigint)', 'pw_reset_resolve(bigint, text)',
    'schedule_upload(date, jsonb)', 'schedule_upload_info()', 'tl_group_info()',
    'tl_schedule_decide(bigint, boolean, text)', 'tl_schedule_get(bigint)', 'tl_schedule_pending()',
    'tl_schedule_submit(date, jsonb, text)', 'tl_schedule_withdraw(bigint)']
  loop
    begin
      execute format('revoke execute on function public.%s from public, anon', f);
      execute format('grant execute on function public.%s to authenticated', f);
    exception when undefined_function then raise notice 'lewati %', f;
    end;
  end loop;
end $$;

-- 5) search_path tetap untuk fungsi bantu.
do $$
declare r record;
begin
  for r in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('random_code','minutes_between','local_today','at_local','local_now','role_level',
             'role_label','needs_approval','short_name_','req_label_','bagian','tgl_id_')
  loop
    execute format('alter function %s set search_path = public, extensions', r.sig);
  end loop;
end $$;

-- 6) Index untuk foreign key (hapus/ubah karyawan & join lebih cepat).
create index if not exists attendance_device_idx on attendance(device_id);
create index if not exists attendance_shift_idx on attendance(shift_code);
create index if not exists audit_log_actor_idx on audit_log(actor_id);
create index if not exists door_exits_request_idx on door_exits(request_id);
create index if not exists door_exits_scanned_by_idx on door_exits(scanned_by);
create index if not exists push_outbox_emp_idx on push_outbox(employee_id);
create index if not exists pw_reset_handled_by_idx on pw_reset_requests(handled_by);
create index if not exists requests_decided_by_idx on requests(decided_by);
create index if not exists requests_delegate_idx on requests(delegate_id);
create index if not exists requests_new_shift_idx on requests(new_shift);
create index if not exists scan_log_by_emp_idx on scan_log(by_emp);
create index if not exists scan_log_device_idx on scan_log(device_id);
create index if not exists schedule_live_by_emp_idx on schedule_live(by_emp);
create index if not exists schedule_months_pub_idx on schedule_months(published_by);
create index if not exists schedules_shift_idx on schedules(shift_code);
create index if not exists schedules_updated_by_idx on schedules(updated_by);
create index if not exists tl_sched_mgr_idx on tl_schedule_requests(mgr_by);
create index if not exists tl_sched_rej_idx on tl_schedule_requests(rejected_by);
create index if not exists tl_sched_sm_idx on tl_schedule_requests(sm_by);
create index if not exists tl_sched_sub_idx on tl_schedule_requests(submitted_by);

-- 7) Kebijakan ganda di tabel shifts: baca untuk semua, ubah hanya admin.
drop policy if exists shifts_write on shifts;
drop policy if exists shifts_ins on shifts;
drop policy if exists shifts_upd on shifts;
drop policy if exists shifts_del on shifts;
create policy shifts_ins on shifts for insert to authenticated with check (is_admin());
create policy shifts_upd on shifts for update to authenticated using (is_admin()) with check (is_admin());
create policy shifts_del on shifts for delete to authenticated using (is_admin());
