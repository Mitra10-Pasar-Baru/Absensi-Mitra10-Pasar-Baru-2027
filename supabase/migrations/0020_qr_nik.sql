-- QR kartu berisi NIK. Kode lama (M10-…) tetap diterima.
create or replace function emp_by_qr(p_qr text) returns setof employees
language sql stable security definer set search_path = public as $$
  select * from employees
   where qr_token = trim(coalesce(p_qr, ''))
      or upper(nik) = upper(trim(coalesce(p_qr, '')))
   order by (qr_token = trim(coalesce(p_qr, ''))) desc, active desc
   limit 1
$$;
revoke execute on function emp_by_qr(text) from public, anon, authenticated;

-- Pakai emp_by_qr di fungsi scan yang ada (isi fungsi lain tidak berubah).
do $$
declare f record; d text; n int := 0;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
            where s.nspname = 'public' and p.proname in ('kiosk_scan', 'lp_scan_at') loop
    d := pg_get_functiondef(f.oid);
    if position('from employees where qr_token = trim(p_qr)' in d) = 0 then raise exception 'Pola scan tidak ditemukan di %', f.proname; end if;
    execute replace(d, 'from employees where qr_token = trim(p_qr)', 'from emp_by_qr(p_qr)');
    n := n + 1;
  end loop;
  if n < 2 then raise exception 'Fungsi scan tidak lengkap (%)', n; end if;
  -- Tablet LP mencocokkan QR secara lokal lewat hash: tambahkan hash NIK.
  select p.oid into f from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = 'lp_snapshot';
  d := pg_get_functiondef(f.oid);
  if position('''h'', encode(extensions.digest(e.qr_token, ''sha256''), ''hex''),' in d) = 0 then raise exception 'Pola lp_snapshot tidak ditemukan'; end if;
  execute replace(d, '''h'', encode(extensions.digest(e.qr_token, ''sha256''), ''hex''),',
    '''h'', encode(extensions.digest(e.qr_token, ''sha256''), ''hex''), ''hn'', encode(extensions.digest(e.nik, ''sha256''), ''hex''),');
  -- Konfirmasi approval dengan ID card: NIK sendiri juga diterima.
  select p.oid into f from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = 'decide_request';
  d := pg_get_functiondef(f.oid);
  if position('trim(p_card) = (select qr_token from employees where id = v_me)' in d) = 0 then raise exception 'Pola decide_request tidak ditemukan'; end if;
  execute replace(d, 'trim(p_card) = (select qr_token from employees where id = v_me)', 'exists (select 1 from emp_by_qr(p_card) x where x.id = v_me)');
end $$;

create or replace function check_my_card(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me employees; v_owner employees;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  if v_me.id is null then raise exception 'Akun tidak dikenal'; end if;
  select * into v_owner from emp_by_qr(p_token);
  if v_owner.id = v_me.id then return jsonb_build_object('ok', true); end if;
  perform audit('Scan ID card approver gagal', jsonb_build_object('qr_milik', coalesce(v_owner.name, 'tidak dikenal')));
  return jsonb_build_object('ok', false, 'owner', v_owner.name);
end $$;
grant execute on function check_my_card(text) to authenticated;
