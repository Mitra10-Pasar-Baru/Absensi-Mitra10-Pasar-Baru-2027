-- 0017: Wewenang jadwal Sales MOBILE (permintaan Erik, 10 Des 2026).
-- Team Leader tetap mengisi jadwal semua karyawan di zonanya, KECUALI Sales · MOBILE:
-- jadwal Sales MOBILE hanya boleh diisi oleh atasan langsungnya (supervisor_id).
-- Manager/HR/Store Manager tetap boleh semua.
create or replace function upload_scope_ids(p_me uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select e.id from employees e, employees me
   where me.id = p_me and me.active and e.active and not e.lp_pintu
     and (me.role in ('manager','hr','store_manager')
          or (me.role = 'team_leader' and (
                (bagian(e.department, e.zone) <> 'Sales · MOBILE' and bagian(e.department, e.zone) = bagian(me.department, me.zone))
             or (bagian(e.department, e.zone) = 'Sales · MOBILE' and e.supervisor_id = me.id))))
$$;
