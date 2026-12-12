\set ON_ERROR_STOP 1
create or replace function pg_temp.check(t text, ok boolean) returns void language plpgsql as $$
begin if not coalesce(ok,false) then raise exception 'CHECK FAILED: %', t; end if; raise notice 'ok %', t; end $$;
create or replace function pg_temp.login(u text) returns void language sql as $$
  select set_config('role','authenticated',false), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000'||u,false) $$;
create or replace function pg_temp.fails(q text, pat text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return sqlerrm ilike '%'||pat||'%'; end $$;
reset role; delete from push_outbox;
select id as dewi, qr_token as dewi_qr from employees where name = 'Dewi Lestari' \gset
select id as rudi from employees where name = 'Rudi Hartono' \gset
select nik as budi_nik from employees where name = 'Budi Santoso' \gset
-- pemverifikasi berlangganan notifikasi
select pg_temp.login('04'); select push_subscribe('https://push.test/d4','k','a','uji');
select pg_temp.login('02'); select push_subscribe('https://push.test/d2','k','a','uji');
select pg_temp.login('08'); select push_subscribe('https://push.test/d8','k','a','uji');
-- QR belum dikenal di-scan di pintu
select pg_temp.login('aa'); select lp_scan_at('2410587', 'absen', null, now() - interval '20 minutes', 'uji-daftar-1');
reset role;
select pg_temp.check('scan tidak dikenal tercatat', exists (select 1 from scan_log where kind = 'tidak_dikenal' and raw = '2410587'));

-- ===== publik (anon) =====
set role anon;
select pg_temp.check('opsi: atasan tersedia', jsonb_array_length(reg_options()->'supervisors') > 0);
select pg_temp.check('opsi: kasir otomatis', reg_options()->'auto'->'Kasir'->'staff'->>'zone' = 'Cashier');
select pg_temp.check('cek NIK baru', reg_check('2410587')->>'state' = 'baru');
select pg_temp.check('cek NIK terdaftar', reg_check(:'budi_nik')->>'state' = 'terdaftar');
select pg_temp.check('tanpa atasan ditolak', pg_temp.fails($$select reg_submit('{"nik":"2410587","name":"Dimas","department":"Kasir","role":"staff"}')$$, 'atasan'));
select pg_temp.check('jabatan manager ditolak', pg_temp.fails(format($$select reg_submit('{"nik":"2410587","name":"Dimas","department":"Kasir","role":"manager","supervisor_id":"%s"}')$$, :'dewi'), 'jabatan'));
select reg_submit(jsonb_build_object('nik','2410587','name','  dimas   aditya ','department','Kasir','role','staff',
  'zone','ZONA 9','brand','asal','supervisor_id', :'dewi'))->>'token' as tok \gset
select pg_temp.check('cek NIK menunggu', reg_check('2410587')->>'state' = 'menunggu');
select pg_temp.check('daftar dobel ditolak', pg_temp.fails(format($$select reg_submit('{"nik":"2410587","name":"Dimas","department":"Kasir","role":"staff","supervisor_id":"%s"}')$$, :'dewi'), 'menunggu'));
select pg_temp.check('status menunggu', reg_status(:'tok')->>'status' = 'pending');
select pg_temp.check('anon tidak bisa lihat daftar', pg_temp.fails($$select reg_list('pending')$$, 'permission'));
reset role;
select id as rid from emp_registrations where token = :'tok' \gset
select pg_temp.check('isian otomatis kasir', (select zone = 'Cashier' and brand = 'Staff Cashier' and category = 'FRONT' and name = 'dimas aditya' and from_scan from emp_registrations where id = :'rid'));
select pg_temp.check('notif ke atasan & HR', (select count(distinct employee_id) from push_outbox where url = '#/pendaftaran?id=' || :'rid') >= 2);
select pg_temp.check('TL lain tidak dapat notif', not exists (select 1 from push_outbox where url = '#/pendaftaran?id=' || :'rid' and employee_id = :'rudi'));

-- ===== verifikasi =====
select pg_temp.login('08');
select pg_temp.check('TL lain tidak melihat', jsonb_array_length(reg_list('pending')) = 0);
select pg_temp.check('TL lain tidak bisa memutus', pg_temp.fails(format($$select reg_decide('%s', true, null)$$, :'rid'), 'bukan untuk Anda'));
select pg_temp.login('04');
select pg_temp.check('atasan melihat', jsonb_array_length(reg_list('pending')) = 1 and reg_pending_count() = 1);
select pg_temp.check('detail ada jumlah scan', (reg_get(:'rid')->>'scans')::int = 1);
select pg_temp.check('atasan wajib scan kartu', pg_temp.fails(format($$select reg_decide('%s', true, null)$$, :'rid'), 'ID card'));
select reg_decide(:'rid', true, :'dewi_qr', '{"name":"Dimas Aditya Pratama","nik":"999"}');
select pg_temp.login('02');
select pg_temp.check('pemroses kedua ditolak', pg_temp.fails(format($$select reg_decide('%s', true, null)$$, :'rid'), 'Sudah diproses oleh Dewi'));
select pg_temp.check('hilang dari menunggu HR', jsonb_array_length(reg_list('pending')) = 0 and jsonb_array_length(reg_list('selesai')) = 1);
reset role;
select pg_temp.check('karyawan dibuat sesuai koreksi', (select name = 'Dimas Aditya Pratama' and nik = '2410587' and department = 'Kasir' and zone = 'Cashier'
  and brand = 'Staff Cashier' and category = 'FRONT' and role = 'staff' and supervisor_id = :'dewi' and activation_code is not null from employees where nik = '2410587'));
select pg_temp.check('scan pagi masuk absensi', exists (select 1 from attendance a join employees e on e.id = a.employee_id where e.nik = '2410587' and a.work_date = local_today() and a.check_in is not null));
select pg_temp.check('notif pemverifikasi lain diganti', exists (select 1 from push_outbox where kind = 'selesai' and url = '#/pendaftaran?id=' || :'rid'));
select pg_temp.check('pemutus tidak dapat notif selesai', not exists (select 1 from push_outbox where kind = 'selesai' and employee_id = :'dewi'));
set role anon;
select pg_temp.check('status: QR & kode aktivasi', (select s->>'status' = 'approved' and s->>'qr' is not null and s->>'code' is not null and s->>'decided_by' like 'Dewi%' from (select reg_status(:'tok') s) x));
select pg_temp.check('cek NIK kini terdaftar', reg_check('2410587')->>'state' = 'terdaftar');
-- Sales: brand diseragamkan, zona wajib
reset role; update employees set department = 'Sales', zone = 'ZONA 2', brand = 'TOTO' where name = 'Sari Wulandari';
set role anon;
select pg_temp.check('sales tanpa zona ditolak', pg_temp.fails(format($$select reg_submit('{"nik":"2410600","name":"Yoga","department":"Sales","role":"staff","brand":"toto","supervisor_id":"%s"}')$$, :'dewi'), 'zona'));
select reg_submit(jsonb_build_object('nik','2410600','name','Yoga','department','Sales','role','staff','zone','ZONA 2','brand',' toto ','supervisor_id', :'dewi'))->>'token' as tok2 \gset
select pg_temp.check('brand diseragamkan', reg_status(:'tok2')->>'brand' = 'TOTO' and reg_status(:'tok2')->>'category' = 'COMMERCIAL');
-- tolak oleh HR (tanpa scan)
reset role; select id as rid2 from emp_registrations where token = :'tok2' \gset
select pg_temp.login('02'); select reg_decide(:'rid2', false, null, null, 'Bukan karyawan toko ini');
set role anon;
select pg_temp.check('status ditolak + alasan', reg_status(:'tok2')->>'status' = 'rejected' and reg_status(:'tok2')->>'reason' like 'Bukan%');
reset role;
select 'SEMUA UJI DAFTAR LULUS';
-- Sales TL: brand otomatis
set role anon;
select pg_temp.check('opsi: sales TL brand otomatis', reg_options()->'auto'->'Sales'->'team_leader'->>'brand' = 'Team Leader Comm');
select reg_submit(jsonb_build_object('nik','2410700','name','Tono','department','Sales','role','team_leader','zone','ZONA 2','brand','asal','supervisor_id', :'dewi'))->>'token' as tok3 \gset
select pg_temp.check('sales TL brand diisi otomatis', reg_status(:'tok3')->>'brand' = 'Team Leader Comm');
reset role;
select 'UJI SALES TL LULUS';
