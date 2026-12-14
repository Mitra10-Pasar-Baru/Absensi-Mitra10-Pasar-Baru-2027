-- Pulang tanpa approval: tampil di aplikasi TL/atasan dan bisa ditindaklanjuti.
-- Sebelumnya baris status 'tanpa' hanya terlihat di tablet LP-PK; notifikasi HP membuka Beranda TL
-- yang tidak menampilkan apa pun, dan bila tak satu pun penerima mengaktifkan notifikasi HP, tidak ada yang tahu.

-- 1) Daftar di Beranda TL: ikutkan 'tanpa' (sudah scan pulang tanpa pernah minta izin).
create or replace function pulang_pending() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', e.name, 'bagian', bagian(e.department, e.zone),
           'shift', (select shift_name from shift_window(e.id, p.work_date)), 'planned_out', p.planned_out,
           'requested_at', p.requested_at, 'out_at', p.out_at, 'out_unapproved', p.out_unapproved, 'stage', p.stage,
           'tanpa', p.status = 'tanpa', 'mine', my_emp_id() = e.supervisor_id)
         order by coalesce(p.requested_at, p.out_at)), '[]')
    from pulang_requests p join employees e on e.id = p.employee_id
   where p.status in ('pending', 'tanpa') and p.work_date >= local_today() - 1
     and (my_emp_id() = any(p.notified) or my_emp_id() = e.supervisor_id
          or exists (select 1 from employees m where m.id = my_emp_id() and m.role = 'store_manager'))
$$;

-- 2) Keputusan: 'tanpa' boleh disetujui/ditolak belakangan; tanda "pulang sebelum disetujui" tetap tercatat.
create or replace function pulang_decide(p_ids bigint[], p_ok boolean, p_card text default null, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me employees; r pulang_requests; n int := 0; m int := 0;
begin
  select * into v_me from employees where id = my_emp_id() and active;
  if v_me.id is null then raise exception 'Akun tidak dikenal'; end if;
  if v_me.role not in ('hr','store_manager') then
    if p_card is null or (select id from emp_by_qr(p_card) limit 1) is distinct from v_me.id then
      raise exception 'ID card tidak cocok. Scan ID card milik Anda sendiri.'; end if;
  end if;
  for r in select * from pulang_requests where id = any(p_ids) order by id for update loop
    if r.status not in ('pending', 'tanpa') or not pulang_can_(v_me.id, r) then m := m + 1; continue; end if;
    update pulang_requests set status = case when p_ok then 'approved' else 'rejected' end, decided_by = v_me.id, decided_at = now(),
      note = nullif(trim(p_note), ''),
      out_unapproved = case when p_ok and r.status = 'pending' then false else out_unapproved end
     where id = r.id;
    perform push_enqueue(r.employee_id, 'keputusan',
      case when r.status = 'tanpa' then (case when p_ok then 'Pulang Anda disetujui atasan' else 'Pulang Anda ditolak atasan' end)
           when p_ok then 'Izin pulang disetujui' else 'Izin pulang ditolak' end,
      case when r.status = 'tanpa' then (case when p_ok then 'Disetujui ' || v_me.name || ' (belakangan). Lain kali minta izin pulang dulu sebelum scan.'
                                              else 'Ditolak ' || v_me.name || coalesce(': ' || nullif(trim(p_note), ''), '') end)
           when p_ok then 'Disetujui ' || v_me.name || '. Silakan scan pulang di tablet pintu.'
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

-- 3) Scan pulang tanpa approval: atasan langsung selalu ikut diberi tahu; bila tak satu pun penerima
--    punya notifikasi HP aktif, naik ke Manager bertugas / Store Manager.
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
  select * into e from employees where id = new.employee_id;
  t := case when r.id is not null and cardinality(r.notified) > 0 then r.notified else pulang_stage1_(new.employee_id) end;
  if e.supervisor_id is not null and not e.supervisor_id = any(t)
     and exists (select 1 from employees s where s.id = e.supervisor_id and s.active and not s.lp_pintu) then
    t := t || e.supervisor_id;
  end if;
  if not exists (select 1 from push_subscriptions s where s.employee_id = any(t)) then
    t := t || array(select x from unnest(pulang_stage2_()) x where not x = any(t));
  end if;
  insert into pulang_requests(employee_id, work_date, planned_out, status, out_at, out_unapproved, notified)
  values (new.employee_id, new.work_date, w.t_end, 'tanpa', new.check_out, true, t)
  on conflict (employee_id, work_date) do update set out_at = excluded.out_at, out_unapproved = true, notified = excluded.notified;
  perform pulang_notify_(t, 'Pulang tanpa approval: ' || e.name,
    e.name || ' (' || bagian(e.department, e.zone) || ') scan pulang ' || to_char(at_local_time_(new.check_out), 'HH24.MI')
    || ' sebelum izin pulang disetujui. Ketuk untuk menindaklanjuti.');
  return new;
end $$;
revoke execute on function attendance_pulang_() from public, anon, authenticated;
