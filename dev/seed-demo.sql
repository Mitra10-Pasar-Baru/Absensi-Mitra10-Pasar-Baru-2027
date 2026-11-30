-- Data contoh untuk pengujian lokal (bukan untuk produksi). Kata sandi semua akun contoh: rahasia1
\set ON_ERROR_STOP 1
select bootstrap_store_manager('SM001', 'Erik Wijaya');
insert into auth.users(id, email, encrypted_password) values
 ('00000000-0000-0000-0000-000000000002','hr001@karyawan.mitra10pb.app','rahasia1'),
 ('00000000-0000-0000-0000-000000000003','mg001@karyawan.mitra10pb.app','rahasia1'),
 ('00000000-0000-0000-0000-000000000004','tl001@karyawan.mitra10pb.app','rahasia1'),
 ('00000000-0000-0000-0000-000000000005','st001@karyawan.mitra10pb.app','rahasia1'),
 ('00000000-0000-0000-0000-000000000006','st002@karyawan.mitra10pb.app','rahasia1');
with sm as (select id from employees where nik='SM001')
insert into employees(nik, name, role, department, supervisor_id, user_id)
select 'HR001','Maya Sari','hr'::role_t,'HR',(select id from sm),'00000000-0000-0000-0000-000000000002'::uuid union all
select 'MG001','Andi Wirawan','manager'::role_t,'Kasir',(select id from sm),'00000000-0000-0000-0000-000000000003'::uuid;
insert into employees(nik, name, role, department, supervisor_id, user_id) values
 ('TL001','Dewi Lestari','team_leader','Kasir',(select id from employees where nik='MG001'),'00000000-0000-0000-0000-000000000004');
insert into employees(nik, name, role, department, supervisor_id, user_id) values
 ('ST001','Budi Santoso','staff','Kasir',(select id from employees where nik='TL001'),'00000000-0000-0000-0000-000000000005'),
 ('ST002','Sari Wulandari','staff','Kasir',(select id from employees where nik='TL001'),'00000000-0000-0000-0000-000000000006'),
 ('ST003','Joko Prasetyo','staff','Kasir',(select id from employees where nik='TL001'),null),
 ('ST004','Rina Putri','staff','Kasir',(select id from employees where nik='TL001'),null);
-- jadwal bulan ini & bulan depan (pola bergilir)
insert into schedules(employee_id, work_date, shift_code)
select e.id, d::date, (array['P','P','S','S','L'])[1 + ((extract(doy from d)::int + row_number() over (partition by d order by e.nik)::int) % 5)]
from employees e cross join generate_series(date_trunc('month', local_today()), date_trunc('month', local_today()) + interval '2 month' - interval '1 day', interval '1 day') d
where e.role in ('staff','team_leader');
insert into schedule_months(month, status, published_at) values (date_trunc('month', local_today()), 'published', now());
select 'kode aktivasi Erik: ' || activation_code from employees where nik='SM001';
