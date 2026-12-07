-- Tambahan untuk simulasi dengan data toko asli (src/demo/data/*.sql): riwayat absen dan contoh pengajuan.
-- Tidak menyebut NIK/nama: contoh dipilih dari struktur tim.

-- Riwayat absen hari-hari sebelumnya bulan ini
insert into attendance(employee_id, work_date, shift_code, check_in, check_out, late_minutes, early_minutes, device_id)
select s.employee_id, s.work_date, s.shift_code,
       ((s.work_date + sh.start_time) at time zone 'Asia/Jakarta') + make_interval(mins => x.late - 6),
       ((s.work_date + sh.end_time) at time zone 'Asia/Jakarta') + make_interval(mins => 3 + (hashtext(s.employee_id::text || s.work_date) & 7)),
       case when x.late - 6 > 5 then x.late - 6 else 0 end,
       0, (select id from kiosk_devices limit 1)
from schedules s join shifts sh on sh.code = s.shift_code and sh.is_work
cross join lateral (select (abs(hashtext(s.employee_id::text || s.work_date::text)) % 100) as h) hh
cross join lateral (select case when hh.h < 80 then hh.h % 6 when hh.h < 95 then 12 + hh.h % 15 else 0 end as late) x
where s.work_date >= date_trunc('month', local_today()) and s.work_date < local_today()
  and hh.h < 97;

insert into scan_log(device_id, employee_id, scanned_at, kind)
select device_id, employee_id, check_in, 'masuk' from attendance
union all select device_id, employee_id, check_out, 'pulang' from attendance;

-- Team Leader contoh = TL dengan bawahan langsung terbanyak; Staff contoh = dua bawahan pertamanya
create temp table demo_pick as
with tl as (
  select t.id from employees t join employees s on s.supervisor_id = t.id and s.active
  where t.role = 'team_leader' and t.active group by t.id order by count(*) desc, min(t.name) limit 1)
select (select id from tl) as tl,
       (select id from employees where supervisor_id = (select id from tl) and role = 'staff' and active order by name limit 1) as st1,
       (select id from employees where supervisor_id = (select id from tl) and role = 'staff' and active order by name offset 1 limit 1) as st2;

insert into requests(employee_id, type, date_from, date_to, new_shift, reason, approver_id, qr_token, qr_expires, created_at)
select e.id, 'tukar_jadwal', local_today() + 3, local_today() + 3, 'S', 'Ada urusan keluarga pagi hari', e.supervisor_id,
       'REQ-DEMO-1', now() + interval '1 year', now() - interval '1 hour'
from employees e where e.id = (select st1 from demo_pick);
insert into requests(employee_id, type, date_from, date_to, reason, approver_id, created_at)
select e.id, 'cuti', local_today() + 10, local_today() + 11, 'Menghadiri pernikahan saudara', e.supervisor_id, now() - interval '1 hour'
from employees e where e.id = (select tl from demo_pick);
insert into requests(employee_id, type, date_from, date_to, reason, approver_id, status, decided_by, decided_at, decided_via, created_at)
select e.id, 'sakit', local_today() - 4, local_today() - 4, 'Demam', e.supervisor_id, 'approved', e.supervisor_id, now() - interval '4 days', 'scan', now() - interval '4 days'
from employees e where e.id = (select st2 from demo_pick);
update schedules set shift_code = 'SK'
where employee_id = (select st2 from demo_pick) and work_date = local_today() - 4;
delete from attendance where employee_id = (select st2 from demo_pick) and work_date = local_today() - 4;
drop table demo_pick;
