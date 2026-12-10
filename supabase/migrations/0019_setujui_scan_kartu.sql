-- Setujui pengajuan wajib scan QR ID card milik approver sendiri.
-- Pengecualian: tolak, persetujuan sebagai wakil TL, dan HR/Store Manager (boleh jarak jauh).
alter table requests drop constraint if exists requests_decided_via_check;
alter table requests add constraint requests_decided_via_check check (decided_via in ('scan','daftar','otomatis','kartu','jarak_jauh'));
alter table requests drop constraint if exists requests_delegate_via_check;
alter table requests add constraint requests_delegate_via_check check (delegate_via in ('scan','daftar','kartu'));

-- Cek QR ID card sebelum menyetujui; percobaan dengan kartu orang lain dicatat.
create or replace function check_my_card(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me employees; v_owner text;
begin
  select * into v_me from employees where user_id = auth.uid() and active;
  if v_me.id is null then raise exception 'Akun tidak dikenal'; end if;
  if trim(coalesce(p_token, '')) = v_me.qr_token then return jsonb_build_object('ok', true); end if;
  select name into v_owner from employees where qr_token = trim(coalesce(p_token, ''));
  perform audit('Scan ID card approver gagal', jsonb_build_object('qr_milik', coalesce(v_owner, 'tidak dikenal')));
  return jsonb_build_object('ok', false, 'owner', v_owner);
end $$;
grant execute on function check_my_card(text) to authenticated;

drop function if exists decide_request(bigint, boolean, text, text);
create or replace function decide_request(p_id bigint, p_approve boolean, p_note text default null, p_scan_token text default null, p_card text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r requests; v_me uuid := my_emp_id(); v_role text; v_as text; v_via text; v_pemohon text; v_card_ok boolean;
begin
  select * into r from requests where id = p_id for update;
  if r.id is null then raise exception 'Pengajuan tidak ditemukan'; end if;
  v_as := decide_as(r, v_me);
  if v_as is null then raise exception 'Anda tidak berwenang memutuskan pengajuan ini'; end if;
  select role into v_role from employees where id = v_me;
  v_card_ok := p_card is not null and trim(p_card) = (select qr_token from employees where id = v_me);
  if p_card is not null and not v_card_ok then raise exception 'Bukan ID card Anda. Pindai ID card atas nama Anda sendiri.'; end if;
  if p_approve and v_as <> 'wakil' and not v_card_ok and v_role not in ('hr','store_manager') then
    raise exception 'Setujui perlu scan ID card Anda';
  end if;
  v_via := case when v_card_ok then 'kartu'
                when p_scan_token is not null and p_scan_token = r.qr_token and r.qr_expires > now() - interval '10 minutes' then 'scan'
                when p_approve and v_as <> 'wakil' then 'jarak_jauh'
                else 'daftar' end;
  v_pemohon := (select name from employees where id = r.employee_id);

  if v_as = 'wakil' and p_approve then
    update requests set delegate_id = v_me, delegate_at = now(), delegate_via = v_via,
      delegate_note = nullif(trim(p_note), ''), qr_token = null
    where id = r.id;
    perform audit('Menyetujui pengajuan sebagai wakil Team Leader (menunggu Manager)',
      jsonb_build_object('id', r.id, 'kode', 'PJ-' || lpad(r.id::text, 4, '0'), 'jenis', r.type, 'via', v_via,
                         'pemohon', v_pemohon, 'mewakili', (select name from employees where id = r.approver_id)));
  else
    update requests set status = case when p_approve then 'approved'::req_status else 'rejected'::req_status end,
      decided_by = v_me, decided_at = now(), decided_via = v_via, note = nullif(trim(p_note), ''), qr_token = null
    where id = r.id;
    if p_approve then perform apply_request(r, v_me); end if;
    perform audit(case when p_approve then 'Menyetujui pengajuan' else 'Menolak pengajuan' end
                  || case when v_as = 'wakil' then ' sebagai wakil Team Leader' else '' end,
      jsonb_build_object('id', r.id, 'kode', 'PJ-' || lpad(r.id::text, 4, '0'), 'jenis', r.type, 'via', v_via,
                         'pemohon', v_pemohon));
  end if;
  select * into r from requests where id = r.id;
  return request_json(r);
end $$;
grant execute on function decide_request(bigint, boolean, text, text, text) to authenticated;
