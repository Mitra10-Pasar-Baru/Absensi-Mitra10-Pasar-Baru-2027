-- Data toko Mitra10 Pasar Baru untuk simulasi (dijalankan setelah dev/seed-demo.sql).
-- Jam shift toko (dari form data awal Erik)
update shifts set start_time='07:30', end_time='15:30' where code='P';
update shifts set start_time='14:00', end_time='22:00' where code='S';
update shifts set name='Midle', start_time='12:00', end_time='20:00' where code='M';

-- Store Manager, Manager, dan HR sesuai data karyawan toko
update employees set nik='019400', department='Manager' where nik='SM001';
update employees set nik='025546', name='Riki Setiawan', department='Manager' where nik='MG001';
update auth.users set email='025546@karyawan.mitra10pb.app' where id='00000000-0000-0000-0000-000000000003';
update employees set nik='029689', name='Ratna Rahayu', supervisor_id=null where nik='HR001';
update auth.users set email='029689@karyawan.mitra10pb.app' where id='00000000-0000-0000-0000-000000000002';
insert into auth.users(id, email, encrypted_password) values
 ('00000000-0000-0000-0000-000000000011','006993@karyawan.mitra10pb.app','rahasia1'),
 ('00000000-0000-0000-0000-000000000012','011584@karyawan.mitra10pb.app','rahasia1');
insert into employees(nik, name, role, department, supervisor_id, user_id) values
 ('006993','Danny Masrukhi Oktaniar','manager','Manager',(select id from employees where nik='019400'),'00000000-0000-0000-0000-000000000011'),
 ('011584','Ismi Maulana','manager','Manager',(select id from employees where nik='019400'),'00000000-0000-0000-0000-000000000012');

-- Jadwal Manager Desember 2026 (Schedule MOD PSB, sheet "Des 26" versi revisi).
-- Satu huruf per tanggal 1..31: P Pagi, S Siang, L Libur (OFF), C Cuti (CT).
insert into schedules(employee_id, work_date, shift_code)
select e.id, date '2026-12-01' + (i - 1), substr(j.codes, i, 1)
from (values
 ('019400','PPPPPLPPPPPPLCCCCCCLPPPPSSLPPPP'),
 ('025546','SSLPPPPPPLSSSSSSLSSSSSSLPPPPPPL'),
 ('006993','LCSSSSSLSSSSSSLPPPPPPLCSSSSSLSS'),
 ('011584','PLCSSSSSLPPPPPPLSSSSSSLPPPPSSLP')
) j(nik, codes)
join employees e on e.nik = j.nik
cross join generate_series(1, 31) i;
