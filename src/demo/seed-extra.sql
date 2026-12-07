-- Tambahan data untuk simulasi di browser (mode demo). Kata sandi semua akun: rahasia1
insert into auth.users(id, email, encrypted_password) values
 ('00000000-0000-0000-0000-000000000001','sm001@karyawan.mitra10pb.app','rahasia1');
update employees set user_id = '00000000-0000-0000-0000-000000000001', activation_code = null, activation_expires = null where nik = 'SM001';

-- Tablet pintu yang sudah terdaftar (token: DEMO-KIOSK)
insert into kiosk_devices(name, token_hash, last_seen)
values ('Tablet Pintu Karyawan', encode(extensions.digest('DEMO-KIOSK', 'sha256'), 'hex'), now());

-- Tim kedua (Gudang) agar tampilan tim & rekap lebih terisi
insert into employees(nik, name, role, department, supervisor_id) values
 ('TL002','Rudi Hartono','team_leader','Gudang',(select id from employees where nik='MG001'));
insert into employees(nik, name, role, department, supervisor_id) values
 ('ST005','Agus Setiawan','staff','Gudang',(select id from employees where nik='TL002')),
 ('ST006','Lina Marlina','staff','Gudang',(select id from employees where nik='TL002')),
 ('ST007','Hendra Gunawan','staff','Gudang',(select id from employees where nik='TL002'));
insert into schedules(employee_id, work_date, shift_code)
select e.id, d::date, (array['P','S','P','S','L'])[1 + ((extract(doy from d)::int + row_number() over (partition by d order by e.nik)::int) % 5)]
from employees e cross join generate_series(date_trunc('month', local_today()), date_trunc('month', local_today()) + interval '2 month' - interval '1 day', interval '1 day') d
where e.nik in ('TL002','ST005','ST006','ST007');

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

-- Pengajuan yang menunggu persetujuan (satu per tingkat)
insert into requests(employee_id, type, date_from, date_to, new_shift, reason, approver_id, qr_token, qr_expires, created_at)
select e.id, 'tukar_jadwal', local_today() + 3, local_today() + 3, 'S', 'Ada urusan keluarga pagi hari', e.supervisor_id,
       'REQ-DEMO-BUDI', now() + interval '1 year', now() - interval '3 hours'
from employees e where e.nik = 'ST001';
insert into requests(employee_id, type, date_from, date_to, reason, approver_id, created_at)
select e.id, 'cuti', local_today() + 10, local_today() + 11, 'Menghadiri pernikahan saudara di Bandung', e.supervisor_id, now() - interval '1 day'
from employees e where e.nik = 'TL001';
insert into requests(employee_id, type, date_from, date_to, reason, approver_id, created_at)
select e.id, 'izin', local_today() + 1, local_today() + 1, 'Kontrol ke dokter gigi', e.supervisor_id, now() - interval '5 hours'
from employees e where e.nik = 'MG001';
insert into requests(employee_id, type, date_from, date_to, reason, approver_id, status, decided_by, decided_at, decided_via, created_at)
select e.id, 'sakit', local_today() - 4, local_today() - 4, 'Demam', e.supervisor_id, 'approved', e.supervisor_id, now() - interval '4 days', 'scan', now() - interval '4 days'
from employees e where e.nik = 'ST002';
