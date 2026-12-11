-- Kirim otomatis data absensi bulan lalu (Excel) ke email setiap tanggal 1.
-- Alur: pemicu waktu Apps Script (Gmail proyek) -> Edge Function "laporan-bulanan" (token) -> fungsi ini -> Excel -> email.
create table if not exists report_settings (
  id int primary key default 1 check (id = 1),
  token text not null,
  recipients text[] not null,
  enabled boolean not null default true,
  last_month date, last_at timestamptz, last_result text
);
alter table report_settings enable row level security;
revoke all on report_settings from anon, authenticated;

-- Data tarikan bulanan atas nama Store Manager (fungsi tarik data hanya untuk HR/SM).
create or replace function report_monthly_export(p_token text, p_month date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s report_settings; v_from date; v_to date; v_uid uuid; v_data jsonb;
begin
  select * into s from report_settings where id = 1;
  if s.id is null or p_token is distinct from s.token then raise exception 'Token tidak valid'; end if;
  if not s.enabled then raise exception 'Laporan bulanan sedang dimatikan'; end if;
  v_from := coalesce(date_trunc('month', p_month)::date, (date_trunc('month', local_today()) - interval '1 month')::date);
  v_to := (v_from + interval '1 month' - interval '1 day')::date;
  select user_id into v_uid from employees where role = 'store_manager' and active and user_id is not null order by created_at limit 1;
  if v_uid is null then raise exception 'Akun Store Manager aktif tidak ditemukan'; end if;
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  v_data := hr_export_absensi(v_from, v_to, null, null, 'Bulanan');
  v_data := v_data || jsonb_build_object('by', 'Kirim otomatis (laporan bulanan)');
  update report_settings set last_month = v_from, last_at = now(), last_result = 'dibuat: ' || jsonb_array_length(v_data->'employees') || ' karyawan' where id = 1;
  return jsonb_build_object('from', v_from, 'to', v_to, 'recipients', to_jsonb(s.recipients), 'data', v_data);
end $$;
revoke execute on function report_monthly_export(text, date) from public, anon, authenticated;
grant execute on function report_monthly_export(text, date) to service_role;
