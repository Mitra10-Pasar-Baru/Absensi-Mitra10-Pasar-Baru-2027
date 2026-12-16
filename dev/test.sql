-- Uji logika database secara lokal (lihat dev/README.md). Bukan untuk Supabase produksi.
\set ON_ERROR_STOP 1
\pset tuples_only on
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-000000000001','erik@x'),('00000000-0000-0000-0000-000000000002','maya@x'),
 ('00000000-0000-0000-0000-000000000003','andi@x'),('00000000-0000-0000-0000-000000000004','dewi@x'),
 ('00000000-0000-0000-0000-000000000005','budi@x'),('00000000-0000-0000-0000-000000000006','sari@x'),
 ('00000000-0000-0000-0000-000000000007','nobody@x'),('00000000-0000-0000-0000-000000000008','rudi@x'),('00000000-0000-0000-0000-000000000009','wati@x');
select bootstrap_store_manager('SM001','Erik Wijaya') as code \gset
create or replace function pg_temp.login(u int) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000'||u,false) $$;
create or replace function pg_temp.expect_fail(q text) returns text language plpgsql as $$
begin execute q; raise exception 'EXPECTED FAILURE DID NOT HAPPEN: %', q;
exception when others then if sqlerrm like 'EXPECTED%' then raise; end if; return 'ok ditolak: ' || sqlerrm; end $$;

select pg_temp.login(1);
select 'claim erik', claim_account('SM001', :'code');
select 'erik role', my_profile()->>'role';
select hr_save_employee(jsonb_build_object('nik','HR001','name','Maya HR','role','hr','supervisor_id',my_emp_id())) as hr \gset
select hr_save_employee(jsonb_build_object('nik','MG001','name','Andi Wirawan','role','manager','department','Kasir','supervisor_id',my_emp_id())) as mg \gset
select hr_save_employee(jsonb_build_object('nik','TL001','name','Dewi Lestari','role','team_leader','department','Kasir','supervisor_id',:'mg')) as tl \gset
select hr_save_employee(jsonb_build_object('nik','ST001','name','Budi Santoso','role','staff','department','Kasir','supervisor_id',:'tl')) as st \gset
select hr_save_employee(jsonb_build_object('nik','ST002','name','Sari Wulandari','role','staff','department','Kasir','supervisor_id',:'tl')) as st2 \gset
select pg_temp.expect_fail(format($q$select hr_save_employee(jsonb_build_object('nik','X1','name','Bad','role','team_leader','supervisor_id','%s'))$q$, :'st'));
select pg_temp.expect_fail($q$select hr_save_employee(jsonb_build_object('nik','X2','name','NoSup','role','staff'))$q$);
select pg_temp.expect_fail(format($q$select hr_save_employee(jsonb_build_object('nik','ST009','name','Dup','role','staff','supervisor_id','%s','id',null)) from (select 1) x where false union all select hr_save_employee(jsonb_build_object('nik','ST001','name','Dup','role','staff','supervisor_id','%s'))$q$, :'tl', :'tl'));
select hr_issue_activation(:'hr') c2, hr_issue_activation(:'mg') c3, hr_issue_activation(:'tl') c4, hr_issue_activation(:'st') c5, hr_issue_activation(:'st2') c6 \gset
select kiosk_register('Pintu Karyawan') as ktoken \gset
select 'jadwal', hr_set_schedules(jsonb_build_array(
  jsonb_build_object('employee_id',:'st','work_date',local_today()-1,'shift_code','P'),
  jsonb_build_object('employee_id',:'st2','work_date',local_today()-1,'shift_code','M'),
  jsonb_build_object('employee_id',:'st','work_date',local_today()+1,'shift_code','P'),
  jsonb_build_object('employee_id',:'st','work_date',local_today()+2,'shift_code','P'),
  jsonb_build_object('employee_id',:'st2','work_date',local_today()+1,'shift_code','P')));
select hr_publish_month(date_trunc('month', local_today())::date);
select hr_publish_month(date_trunc('month', local_today()-1)::date);
select hr_publish_month((date_trunc('month', local_today()) + interval '1 month')::date);
select pg_temp.login(2); select 'claim hr', claim_account('HR001', :'c2');
select pg_temp.login(3); select 'claim mg', claim_account('MG001', :'c3');
select pg_temp.login(4); select 'claim tl', claim_account('TL001', :'c4');
select pg_temp.login(5); select 'claim budi', claim_account('ST001', :'c5');
select pg_temp.login(6); select 'claim sari', claim_account('ST002', :'c6');
select pg_temp.login(7); select pg_temp.expect_fail($q$select claim_account('ST001','WRONG')$q$);

-- HR tidak boleh mengangkat diri jadi store manager
select pg_temp.login(2);
select pg_temp.expect_fail(format($q$select hr_save_employee(jsonb_build_object('id','%s','nik','HR001','name','Maya HR','role','store_manager'))$q$, :'hr'));

-- Tablet (anon)
reset role; select qr_token as qr_budi from employees where nik='ST001' \gset
select qr_token as qr_sari from employees where nik='ST002' \gset
reset request.jwt.claim.sub; set role anon;
select 'ping', kiosk_ping(:'ktoken')->>'name';
select 'masuk telat', kiosk_scan(:'ktoken', :'qr_budi', at_local(local_today()-1,'07:30'), 'data:image/jpeg;base64,xx')::text;
select 'dup', kiosk_scan(:'ktoken', :'qr_budi', at_local(local_today()-1,'07:31'))->>'status';
select 'pulang cepat', kiosk_scan(:'ktoken', :'qr_budi', at_local(local_today()-1,'14:00'))::text;
select 'pulang lagi', kiosk_scan(:'ktoken', :'qr_budi', at_local(local_today()-1,'15:05'))->>'kind';
select 'unknown', kiosk_scan(:'ktoken', 'garbage')->>'status';
select pg_temp.expect_fail($q$select kiosk_scan('badtoken', 'x')$q$);
select pg_temp.expect_fail($q$select qr_token from employees$q$);
select pg_temp.expect_fail($q$select * from attendance$q$);
-- Shift malam: masuk 21:00 hari ini, pulang 05:00 besok (scan dikirim offline/terlambat)
select 'malam masuk', kiosk_scan(:'ktoken', :'qr_sari', at_local(local_today()-1,'21:02'))->>'kind';
select 'malam pulang', kiosk_scan(:'ktoken', :'qr_sari', at_local(local_today(),'05:01'))->>'kind';

-- Visibilitas
select pg_temp.login(5);
select 'budi lihat karyawan', string_agg(name, ', ' order by name) from employees;
select 'budi lihat absen', count(*) from attendance;
select 'budi audit', count(*) from audit_log;
select pg_temp.expect_fail($q$select kiosk_register('x')$q$);
select pg_temp.login(4);
select 'dewi lihat karyawan', string_agg(name, ', ' order by name) from employees;
select pg_temp.login(3);
select 'andi lihat absen', count(*) from attendance;

-- Pengajuan Budi: tukar jadwal besok P -> S
select pg_temp.login(5);
select submit_request('tukar_jadwal', local_today()+1, local_today()+1, 'Keperluan keluarga', 'S') as rid \gset
select submit_request('cuti', local_today()+2, local_today()+2, 'Liburan') as rid2 \gset
select pg_temp.expect_fail($q$select submit_request('cuti', local_today()+3, local_today()+40, 'x')$q$);
select request_qr(:rid)->>'token' as rtoken \gset
select 'budi tak bisa approve sendiri', pg_temp.expect_fail(format('select decide_request(%s, true)', :rid));
-- Sari (rekan) scan -> ditolak
select pg_temp.login(6);
select pg_temp.expect_fail(format($q$select request_by_qr('%s')$q$, :'rtoken'));
-- Manager boleh memutuskan pengajuan siapa pun (matriks 7 Des 2026)
select pg_temp.login(3);
select 'manager boleh scan', request_by_qr(:'rtoken')->>'decide_as';
-- Dewi TL scan -> setujui
select pg_temp.login(4);
select 'dewi pending', jsonb_array_length(my_approvals());
select 'dewi scan', request_by_qr(:'rtoken')->>'code';
select 'dewi tanpa kartu', pg_temp.expect_fail(format('select decide_request(%s, true, null, %L)', :rid, :'rtoken'));
select 'dewi kartu orang lain', pg_temp.expect_fail(format('select decide_request(%s, true, null, null, %L)', :rid, 'M10-orang-lain'));
select 'cek kartu salah', (check_my_card('M10-salah')->>'ok') = 'false';
select 'cek kartu NIK sendiri', (check_my_card(my_profile()->>'nik')->>'ok') = 'true';
select 'dewi approve', decide_request(:rid, true, 'oke', :'rtoken', my_profile()->>'qr_token')->>'decided_via';
select 'dewi tolak cuti dari daftar', decide_request(:rid2, false, 'ramai')->>'status';
select pg_temp.login(5);
select 'jadwal besok budi', shift_code from schedules where employee_id = :'st' and work_date = local_today()+1;
select 'requests budi', jsonb_array_length(my_requests());
-- Eskalasi: pengajuan lama
select submit_request('izin', local_today()+1, local_today()+1, 'Urusan') as rid3 \gset
reset role; update requests set created_at = now() - interval '3 days' where id = :rid3;
select pg_temp.login(3);
select 'andi eskalasi', decide_request(:rid3, true, p_card => my_profile()->>'qr_token')->>'status';
-- Koreksi absen Sari
select pg_temp.login(6);
select submit_request('koreksi_absen', local_today()-1, local_today()-1, 'Lupa scan', null, '07:00', '15:00') as rid4 \gset
select pg_temp.login(4); select 'koreksi', decide_request(:rid4, true, p_card => my_profile()->>'qr_token')->>'status';
-- Aturan approval 0002: Manager/HR tanpa approval
select pg_temp.login(3);
select submit_request('izin', local_today()+5, local_today()+5, 'Rapat cabang') as rm \gset
select 'manager langsung berlaku', status, decided_via from requests where id = :rm;
reset role; select 'jadwal izin manager', shift_code from schedules where employee_id = :'mg' and work_date = local_today()+5;
select pg_temp.login(2);
select submit_request('tukar_jadwal', local_today()+5, local_today()+5, 'Tukar', 'S') as rh \gset
select 'hr langsung berlaku', status from requests where id = :rh;
-- Wakil Team Leader
select pg_temp.login(1);
select hr_save_employee(jsonb_build_object('nik','TL002','name','Rudi Hartono','role','team_leader','department','Gudang','supervisor_id',:'mg')) as tl2 \gset
select hr_issue_activation(:'tl2') c8 \gset
select pg_temp.login(8); select 'claim rudi', claim_account('TL002', :'c8');
select pg_temp.login(5);
select submit_request('izin', local_today()+6, local_today()+6, 'Urusan keluarga') as rw \gset
select request_qr(:rw)->>'token' as wtoken \gset
select pg_temp.login(8);
select 'rudi belum boleh (dewi ada)', jsonb_array_length(my_approvals());
select 'rudi scan ditolak', pg_temp.expect_fail(format($q$select request_by_qr('%s')$q$, :'wtoken'));
reset role; insert into schedules(employee_id, work_date, shift_code) values (:'tl', local_today(), 'C')
  on conflict (employee_id, work_date) do update set shift_code = 'C';
select pg_temp.login(6); select 'sari staff bukan wakil', pg_temp.expect_fail(format('select decide_request(%s, true)', :rw));
select pg_temp.login(8);
select 'rudi lihat (dewi cuti)', jsonb_array_length(my_approvals()), my_approvals()->0->>'decide_as';
select 'rudi scan', request_by_qr(:'wtoken')->>'decide_as';
select 'rudi setujui wakil', r->>'status', r->'delegate'->>'name', r->'final_approver'->>'name', r->>'delegate_via'
  from (select decide_request(:rw, true, 'saya wakili', :'wtoken') r) x;
select 'rudi tak bisa dua kali', pg_temp.expect_fail(format('select decide_request(%s, true)', :rw));
reset role; select 'jadwal belum berubah', count(*) from schedules where employee_id = :'st' and work_date = local_today()+6 and shift_code = 'I';
select pg_temp.login(4); select 'dewi tak bisa tahap 2', pg_temp.expect_fail(format('select decide_request(%s, true)', :rw));
select pg_temp.login(3);
select 'andi lihat tahap 2', count(*) from jsonb_array_elements(my_approvals()) e where (e->>'id')::bigint = :rw;
select 'andi setujui akhir', decide_request(:rw, true, p_card => my_profile()->>'qr_token')->>'status';
reset role; select 'jadwal izin budi', shift_code from schedules where employee_id = :'st' and work_date = local_today()+6;
select pg_temp.login(6);
select submit_request('cuti', local_today()+7, local_today()+7, 'Acara') as rw2 \gset
select pg_temp.login(8); select 'wakil tolak final', decide_request(:rw2, false, 'ramai')->>'status';
reset role; update schedules set shift_code = 'P' where employee_id = :'tl' and work_date = local_today();
-- Hak akses 0003
select pg_temp.login(3);
select 'manager is_admin', (my_profile()->>'is_admin'), 'audit', (my_profile()->>'can_audit');
select 'manager lihat audit', count(*) from audit_log;
select 'manager ubah jadwal', hr_set_schedules(jsonb_build_array(jsonb_build_object('employee_id',:'st2','work_date',local_today()+9,'shift_code','S')));
select 'manager tambah karyawan', hr_save_employee(jsonb_build_object('nik','ST003','name','Joko','role','staff','department','Kasir','supervisor_id',:'tl')) is not null;
select 'manager tak bisa ubah store manager', pg_temp.expect_fail(format($q$select hr_save_employee(jsonb_build_object('id','%s','nik','SM001','name','Erik','role','store_manager'))$q$, (select id from employees where nik='SM001')));
select pg_temp.login(4);
select 'tl ubah jadwal tim', hr_set_schedules(jsonb_build_array(jsonb_build_object('employee_id',:'st','work_date',local_today()+9,'shift_code','M')));
select 'tl tak bisa jadwal tim lain', pg_temp.expect_fail(format($q$select hr_set_schedules(jsonb_build_array(jsonb_build_object('employee_id','%s','work_date',local_today()+9,'shift_code','M')))$q$, :'tl2'));
select 'tl tak bisa terbitkan', pg_temp.expect_fail($q$select hr_publish_month(date_trunc('month', local_today())::date)$q$);
select 'tl lihat draft bawahan', count(*) from schedules where employee_id = :'st' and work_date = local_today()+9;
select pg_temp.login(5);
select submit_request('izin', local_today()+10, local_today()+10, 'Urusan bank') as rhr \gset
select request_qr(:rhr)->>'token' as hrtoken \gset
reset role;  -- 0041: HR jarak jauh hanya saat jadwal BTG/L/C
insert into schedules(employee_id, work_date, shift_code) select id, local_today(), 'BTG' from employees where user_id = '00000000-0000-0000-0000-000000000002'
  on conflict (employee_id, work_date) do update set shift_code = 'BTG';
select pg_temp.login(2);
select 'hr scan', request_by_qr(:'hrtoken')->>'decide_as';
select 'hr setujui', decide_request(:rhr, true, null, :'hrtoken')->>'status';
-- 0004: dua Team Leader satu bagian
select pg_temp.login(1);
select hr_save_employee(jsonb_build_object('nik','TL003','name','Wati','role','team_leader','department','Kasir','supervisor_id',:'mg')) as tl3 \gset
select hr_issue_activation(:'tl3') c9 \gset
select pg_temp.login(9); select 'claim wati', claim_account('TL003', :'c9');
select 'wati punya tim', my_profile()->>'has_subordinates';
select 'wati lihat staff kasir', count(*) from employees where role = 'staff' and department = 'Kasir';
select pg_temp.login(6);
select submit_request('izin', local_today()+11, local_today()+11, 'Antar anak') as rk \gset
select pg_temp.login(9);
select 'wati lihat approval', count(*) from jsonb_array_elements(my_approvals()) e where (e->>'id')::bigint = :rk;
select 'wati setujui (dewi ada)', decide_request(:rk, true, p_card => my_profile()->>'qr_token')->>'status';
select 'wati ubah jadwal sari', hr_set_schedules(jsonb_build_array(jsonb_build_object('employee_id',:'st2','work_date',local_today()+12,'shift_code','S')));
select pg_temp.login(8);
select 'rudi (gudang) tetap tidak boleh', jsonb_array_length(my_approvals());
-- 0005: HR tanpa atasan, satuan jam
select pg_temp.login(1);
select 'hr tanpa atasan', hr_save_employee(jsonb_build_object('nik','HR002','name','HR Kedua','role','hr')) is not null;
select 'staff tetap wajib atasan', pg_temp.expect_fail($q$select hr_save_employee(jsonb_build_object('nik','ST077','name','Tanpa','role','staff'))$q$);
select pg_temp.login(5);
select submit_request('izin', local_today()+13, local_today()+13, 'Urusan') as rj \gset
select 'qr berlaku ~5 jam', round(extract(epoch from ((request_qr(:rj)->>'expires')::timestamptz - now()))/3600);
reset role; update requests set created_at = now() - interval '3 hours' where id = :rj;
select pg_temp.login(8); select 'rudi wakil setelah 3 jam', decide_request(:rj, true)->'delegate'->>'name';
-- Rekap
select pg_temp.login(2);
select 'rekap', name, hari_kerja, hadir, telat, telat_menit, pulang_cepat, alpa, izin from report_month(date_trunc('month', local_today())::date);
select 'audit terbaru', actor, action from audit_log order by id desc limit 5;
-- reset akun budi
select 'reset', length(hr_issue_activation(:'st'));
reset role; select 'budi user_id setelah reset', user_id is null from employees where nik='ST001';
-- Zona, Brand, Kategori (0006)
select pg_temp.login(2);
select hr_save_employee(jsonb_build_object('nik','ST088','name','Spg Cat','role','staff','department','Sales','zone','Zona A','brand','Avian','category','Cat','supervisor_id',:'tl')) as spg \gset
select 'zbk tersimpan', zone, brand, category from employees where id = :'spg';
select hr_save_employee(jsonb_build_object('id',:'spg','nik','ST088','name','Spg Cat','role','staff','department','Sales','supervisor_id',:'tl')) is not null;
select 'zbk tetap bila tidak dikirim', zone, brand, category from employees where id = :'spg';
select hr_save_employee(jsonb_build_object('id',:'spg','nik','ST088','name','Spg Cat','role','staff','department','Sales','zone','','brand','','category','Cat','supervisor_id',:'tl')) is not null;
select 'zbk dikosongkan', zone is null, brand is null, category from employees where id = :'spg';
select pg_temp.login(5); select 'staff baca kolom zona tanpa error', count(*) from employees where zone is not null or category is not null;
select 'SEMUA TES SELESAI';
